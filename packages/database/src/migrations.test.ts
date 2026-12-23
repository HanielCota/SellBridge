import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { removeEmojis } from "@sellbridge/shared/emoji";
import { AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON } from "@sellbridge/shared/listing-ai";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { loadRootEnvironmentFile } from "@sellbridge/shared/environment-file";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

/*
 * Runs the real migrations on throwaway databases (created and dropped here), so the journal's
 * ordering problems show up in `pnpm test`, not on a customer's old database.
 */
/** Migration setup and cleanup both create or drop several complete databases. */
const MIGRATION_TEST_TIMEOUT = 60_000;

const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
const journal = z
  .object({ entries: z.array(z.object({ idx: z.number(), tag: z.string(), when: z.number() })) })
  .parse(JSON.parse(readFileSync(`${migrationsFolder}/meta/_journal.json`, "utf8")));

/** What 0008_public_api creates; an old database that skipped it has none of these. */
const PUBLIC_API_TABLES = [
  "api_events",
  "api_idempotency_keys",
  "api_keys",
  "api_rate_limits",
  "webhook_deliveries",
  "webhook_endpoints",
];
const PUBLIC_API_INDEXES = [
  "api_events_sequence_idx",
  "api_events_tenant_sequence_idx",
  "api_idempotency_keys_created_idx",
  "api_keys_secret_hash_idx",
  "api_keys_tenant_idx",
  "webhook_deliveries_endpoint_event_idx",
  "webhook_deliveries_due_idx",
  "webhook_deliveries_endpoint_idx",
  "webhook_endpoints_tenant_idx",
];
const PUBLIC_API_FOREIGN_KEYS = [
  "api_events_tenant_id_organization_id_fk",
  "api_idempotency_keys_tenant_id_organization_id_fk",
  "api_keys_tenant_id_organization_id_fk",
  "api_keys_created_by_user_id_user_id_fk",
  "api_rate_limits_api_key_id_api_keys_id_fk",
  "webhook_deliveries_tenant_id_organization_id_fk",
  "webhook_deliveries_endpoint_id_webhook_endpoints_id_fk",
  "webhook_deliveries_event_id_api_events_id_fk",
  "webhook_endpoints_tenant_id_organization_id_fk",
];

let serverUrl = "";
let admin: postgres.Sql;
const created: string[] = [];

beforeAll(() => {
  loadRootEnvironmentFile();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL é obrigatória para os testes de migrations");
  serverUrl = databaseUrl;
  admin = postgres(databaseUrl, { max: 1, onnotice: () => undefined });
});

afterAll(async () => {
  for (const name of created) await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.end();
}, MIGRATION_TEST_TIMEOUT);

/** A new empty database on the same server, dropped after the tests. */
async function throwawayDatabase(): Promise<string> {
  const name = `sb_migrations_${randomBytes(6).toString("hex")}`;
  await admin.unsafe(`CREATE DATABASE "${name}"`);
  created.push(name);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

async function withClient<Result>(
  url: string,
  run: (sql: postgres.Sql) => Promise<Result>,
): Promise<Result> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

async function runMigrator(url: string): Promise<void> {
  await withClient(url, (sql) => migrate(drizzle(sql), { migrationsFolder }));
}

/**
 * Runs the migrations up to `lastIndex` statement by statement and records them the way the
 * migrator does: the database an old deployment left behind.
 */
async function applyMigrationsUpTo(url: string, lastIndex: number): Promise<void> {
  const old = journal.entries.filter((entry) => entry.idx <= lastIndex);
  await withClient(url, async (sql) => {
    for (const entry of old) {
      const file = readFileSync(`${migrationsFolder}/${entry.tag}.sql`, "utf8");
      for (const statement of file.split("--> statement-breakpoint")) {
        if (statement.trim()) await sql.unsafe(statement);
      }
    }
    await sql`create schema drizzle`;
    await sql`create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`;
    for (const entry of old) {
      const file = readFileSync(`${migrationsFolder}/${entry.tag}.sql`, "utf8");
      const hash = createHash("sha256").update(file).digest("hex");
      await sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${entry.when})`;
    }
  });
}

/** Runs one migration alone, so a later one cannot change what the test reads. */
async function applyMigration(url: string, tag: string): Promise<void> {
  const file = readFileSync(`${migrationsFolder}/${tag}.sql`, "utf8");
  await withClient(url, async (sql) => {
    for (const statement of file.split("--> statement-breakpoint")) {
      if (statement.trim()) await sql.unsafe(statement);
    }
  });
}

async function publicApiObjects(url: string) {
  return withClient(url, async (sql) => ({
    tables: (
      await sql<{ name: string }[]>`
        select table_name as name from information_schema.tables
        where table_schema = 'public' and table_name in ${sql(PUBLIC_API_TABLES)}`
    )
      .map((row) => row.name)
      .toSorted(),
    indexes: (
      await sql<{ name: string }[]>`
        select indexname as name from pg_indexes
        where schemaname = 'public' and indexname in ${sql(PUBLIC_API_INDEXES)}`
    )
      .map((row) => row.name)
      .toSorted(),
    foreignKeys: (
      await sql<{ name: string }[]>`
        select conname as name from pg_constraint
        where contype = 'f' and conname in ${sql(PUBLIC_API_FOREIGN_KEYS)}`
    )
      .map((row) => row.name)
      .toSorted(),
  }));
}

/** Every column of the public API tables, as the database describes it. */
async function publicApiColumns(url: string) {
  return withClient(
    url,
    (sql) => sql`
      select table_name, column_name, data_type, column_default, is_nullable
      from information_schema.columns
      where table_schema = 'public' and table_name in ${sql(PUBLIC_API_TABLES)}
      order by table_name, column_name`,
  );
}

const expectedObjects = {
  tables: PUBLIC_API_TABLES.toSorted(),
  indexes: PUBLIC_API_INDEXES.toSorted(),
  foreignKeys: PUBLIC_API_FOREIGN_KEYS.toSorted(),
};

describe("migrations", { timeout: MIGRATION_TEST_TIMEOUT }, () => {
  it("provides production categories without demo accounts and keeps them stable on rerun", async () => {
    const url = await throwawayDatabase();
    await runMigrator(url);
    const before = await withClient(
      url,
      (sql) => sql`select id, slug, name from categories order by slug`,
    );
    expect(before).toHaveLength(12);
    expect(before).toContainEqual(
      expect.objectContaining({ slug: "casa", name: "Casa e decoração" }),
    );
    const demo = await withClient(
      url,
      (sql) =>
        sql`select (select count(*) from "user")::int as users, (select count(*) from suppliers)::int as suppliers`,
    );
    expect(demo[0]).toMatchObject({ users: 0, suppliers: 0 });
    await runMigrator(url);
    const after = await withClient(
      url,
      (sql) => sql`select id, slug, name from categories order by slug`,
    );
    expect([...after]).toEqual([...before]);
  });

  it("translates built-in category labels on upgrade while preserving IDs and custom names", async () => {
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, 45);
    const before = await withClient(url, async (sql) => {
      await sql`update categories set name = 'Custom home category' where slug = 'casa'`;
      return sql`select id, slug from categories order by slug`;
    });
    await runMigrator(url);
    const after = await withClient(
      url,
      (sql) => sql`select id, slug, name from categories order by slug`,
    );
    expect(after.map(({ id, slug }) => ({ id, slug }))).toEqual([...before]);
    expect(after).toContainEqual(
      expect.objectContaining({ slug: "casa", name: "Custom home category" }),
    );
    expect(after).toContainEqual(
      expect.objectContaining({ slug: "beleza", name: "Beleza e cuidados pessoais" }),
    );
    expect(after).toContainEqual(
      expect.objectContaining({ slug: "fitness", name: "Esporte e atividade física" }),
    );
  });

  it("fills missing categories without renaming or replacing existing category IDs", async () => {
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, 44);
    await withClient(
      url,
      (sql) => sql`
      insert into categories (id, slug, name) values
        ('00000000-0000-4000-8000-000000000045', 'casa', 'Customized home category'),
        ('00000000-0000-4000-8000-000000000046', 'handmade', 'Legacy handmade category')`,
    );
    await runMigrator(url);
    const rows = await withClient(
      url,
      (sql) => sql`select id, slug, name from categories order by slug`,
    );
    expect(rows).toHaveLength(13);
    expect(rows).toContainEqual({
      id: "00000000-0000-4000-8000-000000000045",
      slug: "casa",
      name: "Customized home category",
    });
    expect(rows).toContainEqual({
      id: "00000000-0000-4000-8000-000000000046",
      slug: "handmade",
      name: "Legacy handmade category",
    });
  });

  it("M1: a new database takes every migration, and a second run changes nothing", async () => {
    const url = await throwawayDatabase();
    await runMigrator(url);
    await runMigrator(url);
    expect(await publicApiObjects(url)).toEqual(expectedObjects);
    const applied = await withClient(
      url,
      (sql) => sql<{ count: string }[]>`select count(*) from drizzle.__drizzle_migrations`,
    );
    expect(Number(applied[0]?.count)).toBe(journal.entries.length);
  });

  it("M2: a database that recorded 0007 before 0008 existed still gets the public API", async () => {
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, 7);
    // The state the bug leaves behind: 0007 is the newest record, so 0008 looks already applied.
    expect((await publicApiObjects(url)).tables).toEqual([]);

    await runMigrator(url);
    expect(await publicApiObjects(url)).toEqual(expectedObjects);
    // Hand-written repair: the columns must match a database that ran 0008 itself.
    const fresh = await throwawayDatabase();
    await runMigrator(fresh);
    expect([...(await publicApiColumns(url))]).toEqual([...(await publicApiColumns(fresh))]);
    // And the migrations after 0008 ran too (0020 adds this column).
    const column = await withClient(
      url,
      (sql) => sql`
        select 1 from information_schema.columns
        where table_name = 'order_adjustments' and column_name = 'marketplace_key'`,
    );
    expect(column).toHaveLength(1);
  });

  it("M2: 0023 keeps one live connection per shop when two tenants had the same one", async () => {
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, 22);
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at) values
          ('org-old', 'Antiga', 'antiga', now()), ('org-new', 'Nova', 'nova', now())`;
      await sql`
        insert into store_connections (id, tenant_id, marketplace, external_shop_id, shop_name, status, connected_at, access_token_enc) values
          ('00000000-0000-4000-8000-000000000001', 'org-old', 'mercado_livre', 'shop-1', 'Loja', 'connected', '2026-01-01T00:00:00Z', 'cipher'),
          ('00000000-0000-4000-8000-000000000002', 'org-new', 'mercado_livre', 'shop-1', 'Loja', 'expired', '2026-02-01T00:00:00Z', null),
          ('00000000-0000-4000-8000-000000000003', 'org-old', 'mercado_livre', 'shop-2', 'Outra', 'connected', '2026-01-01T00:00:00Z', 'cipher')`;
    });

    await runMigrator(url);

    const rows = await withClient(
      url,
      (sql) =>
        sql<
          {
            id: string;
            status: string;
            last_error: string | null;
            access_token_enc: string | null;
          }[]
        >`select id, status, last_error, access_token_enc from store_connections order by id`,
    );
    expect(rows.map((row) => [row.id.slice(-1), row.status])).toEqual([
      ["1", "disconnected"],
      ["2", "expired"],
      ["3", "connected"],
    ]);
    expect(rows[0]?.last_error).toContain("outra conta");
    expect(rows[0]?.access_token_enc).toBeNull();
    expect(rows[1]?.last_error).toBeNull();
    expect(rows[2]?.access_token_enc).toBe("cipher");
  });
  it("0066 clears profile photos that are not the account's own upload or its Google photo", async () => {
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, 65);
    const ownPhoto = "/api/perfil/foto/user-own/0f6c2d1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f.webp";
    const googlePhoto = "https://lh3.googleusercontent.com/a/photo";
    await withClient(url, async (sql) => {
      await sql`
        insert into "user" (id, name, email, email_verified, image, created_at, updated_at) values
          ('user-own', 'Dona', 'own@example.com', true, ${ownPhoto}, now(), now()),
          ('user-google', 'Google', 'google@example.com', true, ${googlePhoto}, now(), now()),
          ('user-none', 'Sem foto', 'none@example.com', true, null, now(), now()),
          ('user-other-folder', 'Outra pasta', 'other@example.com', true,
            '/api/perfil/foto/user-own/0f6c2d1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f.webp', now(), now()),
          ('user-dots', 'Pontos', 'dots@example.com', true,
            '/api/perfil/foto/user-dots/../../admin', now(), now()),
          ('user-typed', 'Digitada', 'typed@example.com', true, 'https://example.com/photo.png', now(), now())`;
      await sql`
        insert into account (id, account_id, provider_id, user_id, created_at, updated_at) values
          ('account-google', 'google-sub', 'google', 'user-google', now(), now()),
          ('account-typed', 'user-typed', 'credential', 'user-typed', now(), now())`;
    });

    await runMigrator(url);

    const rows = await withClient(
      url,
      (sql) =>
        sql<{ id: string; image: string | null }[]>`select id, image from "user" order by id`,
    );
    expect(rows).toEqual([
      { id: "user-dots", image: null },
      { id: "user-google", image: googlePhoto },
      { id: "user-none", image: null },
      { id: "user-other-folder", image: null },
      { id: "user-own", image: ownPhoto },
      { id: "user-typed", image: null },
    ]);
  });

  it("store_suppliers keeps each shop's supplier and leaves pending shops without one", async () => {
    const migration = journal.entries.find((entry) => entry.tag.endsWith("_store_suppliers"));
    if (migration === undefined) throw new Error("store_suppliers migration missing");
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, migration.idx - 1);
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at)
        values ('org-shops', 'Loja', 'loja-shops', now())`;
      await sql`
        insert into suppliers (id, name, niche, state, city)
        values ('00000000-0000-4000-8000-000000000072', 'Fornecedor', 'Moda', 'SP', 'São Paulo')`;
      await sql`
        insert into store_connections (id, tenant_id, marketplace, external_shop_id, shop_name, supplier_id, connected_at) values
          ('00000000-0000-4000-8000-000000000001', 'org-shops', 'mercado_livre', 'shop-1', 'Com fornecedor',
            '00000000-0000-4000-8000-000000000072', '2026-03-01T00:00:00Z'),
          ('00000000-0000-4000-8000-000000000002', 'org-shops', 'mercado_livre', 'shop-2', 'Pendente',
            null, '2026-03-01T00:00:00Z')`;
    });

    await runMigrator(url);

    const links = await withClient(
      url,
      (sql) => sql<{ store: string; supplier: string; created_at: Date }[]>`
        select store_connection_id as store, supplier_id as supplier, created_at from store_suppliers`,
    );
    expect(links).toEqual([
      {
        store: "00000000-0000-4000-8000-000000000001",
        supplier: "00000000-0000-4000-8000-000000000072",
        created_at: new Date("2026-03-01T00:00:00Z"),
      },
    ]);
  });

  it("sale_paid_at dates each past sale by the first time it was seen paid", async () => {
    const migration = journal.entries.find((entry) => entry.tag.endsWith("_sale_paid_at"));
    if (migration === undefined) throw new Error("sale_paid_at migration missing");
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, migration.idx - 1);
    const orderedAt = "2026-10-30T15:00:00.000Z";
    const paidLater = "2026-11-02T13:00:00.000Z";
    const orders: { id: string; status: string; history: [string, string][] }[] = [
      { id: "1", status: "paid", history: [["paid", orderedAt]] },
      {
        id: "2",
        status: "delivered",
        history: [
          ["pending", orderedAt],
          ["paid", paidLater],
          ["delivered", "2026-11-09T13:00:00Z"],
        ],
      },
      { id: "3", status: "pending", history: [["pending", orderedAt]] },
      { id: "4", status: "cancelled", history: [] },
      { id: "5", status: "returned", history: [] },
      {
        id: "6",
        status: "cancelled",
        history: [
          ["paid", paidLater],
          ["cancelled", "2026-11-05T13:00:00Z"],
        ],
      },
      { id: "7", status: "shipped", history: [["shipped", "2026-10-29T15:00:00Z"]] },
    ];
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at)
        values ('org-paid', 'Loja', 'loja-paid', now())`;
      await sql`
        insert into store_connections (id, tenant_id, marketplace, external_shop_id, shop_name, connected_at)
        values ('00000000-0000-4000-8000-000000000073', 'org-paid', 'mercado_livre', 'shop-paid', 'Loja', now())`;
      for (const order of orders) {
        const orderId = `00000000-0000-4000-8000-00000000020${order.id}`;
        await sql`
          insert into orders (id, tenant_id, store_connection_id, external_order_id, status, total_cents, ordered_at)
          values (${orderId}, 'org-paid', '00000000-0000-4000-8000-000000000073', ${`ML-${order.id}`},
            ${order.status}, 10000, ${orderedAt})`;
        for (const [status, changedAt] of order.history) {
          await sql`
            insert into order_status_changes (tenant_id, order_id, status, changed_at)
            values ('org-paid', ${orderId}, ${status}, ${changedAt})`;
        }
      }
    });

    await runMigrator(url);

    const rows = await withClient(
      url,
      (sql) => sql<{ external_order_id: string; paid_at: Date | null }[]>`
        select external_order_id, paid_at from orders order by external_order_id`,
    );
    expect(rows.map((row) => [row.external_order_id, row.paid_at?.toISOString() ?? null])).toEqual([
      ["ML-1", orderedAt],
      ["ML-2", paidLater],
      ["ML-3", null],
      ["ML-4", null],
      ["ML-5", orderedAt],
      ["ML-6", paidLater],
      // A step dated before the order itself never dates the payment earlier than the order.
      ["ML-7", orderedAt],
    ]);
  });

  it("0069 takes emojis out of stored descriptions exactly as the app does", async () => {
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, 68);
    const descriptions = [
      "🔥 Camiseta de algodão 🔥\n✅ Tamanho M #verão\n  - Lavar à mão.",
      "Oferta🔥imperdível\r\nKit 👍🏽 família 👨‍👩‍👧 Brasil 🇧🇷 passo 1️⃣",
      "🔥🔥🔥\n✨ ✨",
      "  Sem emoji, com recuo e acento: ótima. Marca® Algodão™ ©  ",
    ];
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at)
        values ('org-emoji', 'Loja', 'loja-emoji', now())`;
      await sql`
        insert into suppliers (id, name, niche, state, city)
        values ('00000000-0000-4000-8000-000000000069', 'Fornecedor', 'Moda', 'SP', 'São Paulo')`;
      for (const [index, description] of descriptions.entries()) {
        const productId = `00000000-0000-4000-8000-00000000010${index}`;
        await sql`
          insert into supplier_products (id, supplier_id, sku, title, description, cost_cents, suggested_price_cents)
          values (${productId}, '00000000-0000-4000-8000-000000000069', ${`SKU-${index}`}, 'Produto', ${description}, 100, 200)`;
        await sql`
          insert into listings (tenant_id, supplier_product_id, title, description, price_cents)
          values ('org-emoji', ${productId}, 'Anúncio', ${description}, 200)`;
      }
    });

    await runMigrator(url);

    const expected = descriptions.map((description) => removeEmojis(description));
    const products = await withClient(
      url,
      (sql) =>
        sql<{ description: string }[]>`select description from supplier_products order by sku`,
    );
    const listings = await withClient(
      url,
      (sql) => sql<{ description: string }[]>`
        select listings.description from listings
        join supplier_products on supplier_products.id = listings.supplier_product_id
        order by supplier_products.sku`,
    );
    expect(products.map((row) => row.description)).toEqual(expected);
    expect(listings.map((row) => row.description)).toEqual(expected);
  });

  it("drop_stripe_billing leaves Stripe-linked accounts without a plan and keeps Asaas ones", async () => {
    const migration = journal.entries.find((entry) => entry.tag.endsWith("_drop_stripe_billing"));
    if (migration === undefined) throw new Error("drop_stripe_billing migration missing");
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, migration.idx - 1);
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at) values
          ('org-stripe', 'Stripe', 'stripe-billing', now()),
          ('org-asaas', 'Asaas', 'asaas-billing', now()),
          ('org-customer-only', 'Cliente', 'customer-only-billing', now()),
          ('org-unlinked', 'Sem vínculo', 'unlinked-billing', now()),
          ('org-subscription-only', 'Assinatura', 'subscription-only-billing', now())`;
      await sql`
        insert into billing_accounts (tenant_id, provider, customer_id, subscription_id, plan, status, period_end) values
          ('org-stripe', 'stripe', 'cus_stripe', 'sub_stripe', 'pro', 'active', '2026-12-20T00:00:00Z'),
          ('org-asaas', 'asaas', 'cus_asaas', 'sub_asaas', 'elite', 'active', '2026-12-20T00:00:00Z'),
          ('org-customer-only', 'stripe', 'cus_only', null, 'pro', 'incomplete', null),
          ('org-unlinked', 'stripe', null, null, 'start', 'active', null),
          ('org-subscription-only', 'stripe', null, 'sub_only', 'black', 'past_due', '2026-12-20T00:00:00Z')`;
    });

    await runMigrator(url);

    const rows = await withClient(
      url,
      (sql) => sql<
        {
          tenant_id: string;
          customer_id: string | null;
          subscription_id: string | null;
          plan: string;
          status: string;
        }[]
      >`
        select tenant_id, customer_id, subscription_id, plan, status from billing_accounts
        order by tenant_id`,
    );
    expect([...rows]).toEqual([
      {
        tenant_id: "org-asaas",
        customer_id: "cus_asaas",
        subscription_id: "sub_asaas",
        plan: "elite",
        status: "active",
      },
      {
        tenant_id: "org-customer-only",
        customer_id: null,
        subscription_id: null,
        plan: "free",
        status: "canceled",
      },
      {
        tenant_id: "org-stripe",
        customer_id: null,
        subscription_id: null,
        plan: "free",
        status: "canceled",
      },
      {
        tenant_id: "org-subscription-only",
        customer_id: null,
        subscription_id: null,
        plan: "free",
        status: "canceled",
      },
      {
        tenant_id: "org-unlinked",
        customer_id: null,
        subscription_id: null,
        plan: "start",
        status: "active",
      },
    ]);
  });

  it("M1: the region leftovers of the CPF change are gone and the holder stays", async () => {
    const url = await throwawayDatabase();
    await runMigrator(url);
    const leftovers = await withClient(
      url,
      (sql) => sql<{ name: string }[]>`
        select table_name as name from information_schema.tables
        where table_schema = 'public' and table_name in ('supplier_coverage', 'cep_cache')
        union all
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'tenant_profile'
          and column_name in ('cep', 'state', 'city', 'neighborhood', 'street', 'number', 'complement')`,
    );
    expect(leftovers.map((row) => row.name)).toEqual([]);
    const holder = await withClient(
      url,
      (sql) => sql<{ name: string }[]>`
        select column_name as name from information_schema.columns
        where table_schema = 'public' and table_name = 'tenant_profile'
          and column_name in ('full_name', 'cpf', 'starter_supplier_id')
        order by column_name`,
    );
    expect(holder.map((row) => row.name)).toEqual(["cpf", "full_name", "starter_supplier_id"]);
  });

  it("cancel_queued_parcels_of_cancelled_sales frees the queue of sales cancelled before the fix, once", async () => {
    const migration = journal.entries.find((entry) =>
      entry.tag.endsWith("_cancel_queued_parcels_of_cancelled_sales"),
    );
    if (migration === undefined) throw new Error("cancel_queued_parcels migration missing");
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, migration.idx - 1);
    const store = "00000000-0000-4000-8000-000000000105";
    const supplier = "00000000-0000-4000-8000-000000000106";
    const parcels: { id: string; order: "cancelled" | "paid"; status: string }[] = [
      { id: "1", order: "cancelled", status: "forwarded" },
      { id: "2", order: "cancelled", status: "accepted" },
      { id: "3", order: "cancelled", status: "shipped" },
      { id: "4", order: "paid", status: "forwarded" },
    ];
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at)
        values ('org-cancel', 'Loja', 'loja-cancel', now())`;
      await sql`
        insert into store_connections (id, tenant_id, marketplace, external_shop_id, shop_name, connected_at)
        values (${store}, 'org-cancel', 'shopee', 'shop-cancel', 'Loja', now())`;
      await sql`
        insert into suppliers (id, name, niche, state, city)
        values (${supplier}, 'Fornecedor', 'Teste', 'SP', 'Franca')`;
      for (const parcel of parcels) {
        const orderId = `00000000-0000-4000-8000-00000000030${parcel.id}`;
        await sql`
          insert into orders (id, tenant_id, store_connection_id, external_order_id, status, total_cents, ordered_at)
          values (${orderId}, 'org-cancel', ${store}, ${`SH-${parcel.id}`}, ${parcel.order}, 10000, now())`;
        await sql`
          insert into order_shipments (id, tenant_id, order_id, supplier_id, status, address, items)
          values (${`00000000-0000-4000-8000-00000000040${parcel.id}`}, 'org-cancel', ${orderId},
            ${supplier}, ${parcel.status}, '{}'::jsonb, '[]'::jsonb)`;
      }
    });

    await runMigrator(url);
    const file = readFileSync(`${migrationsFolder}/${migration.tag}.sql`, "utf8");
    await withClient(url, async (sql) => {
      for (const statement of file.split("--> statement-breakpoint")) {
        if (statement.trim()) await sql.unsafe(statement);
      }
    });

    const rows = await withClient(
      url,
      (sql) => sql<{ id: string; status: string; notes: string[] }[]>`
        select s.id, s.status,
          coalesce(array_agg(e.note) filter (where e.id is not null), '{}') as notes
        from order_shipments s
        left join shipment_events e on e.shipment_id = s.id
        group by s.id, s.status
        order by s.id`,
    );
    const cancelNote =
      "Venda cancelada na Shopee. Não envie o produto; se já separou, devolva ao estoque.";
    expect(rows.map((row) => [row.status, row.notes])).toEqual([
      ["cancelled", [cancelNote]],
      ["cancelled", [cancelNote]],
      ["shipped", []],
      ["forwarded", []],
    ]);
  });

  it("free_sales_restart starts older accounts at zero and frees the slots of reversed sales", async () => {
    const migration = journal.entries.find((entry) => entry.tag.endsWith("_free_sales_restart"));
    if (migration === undefined) throw new Error("free_sales_restart migration missing");
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, migration.idx - 1);
    const sales = [
      { id: "1", tenant: "org-older", slot: 1, reversed: false },
      { id: "2", tenant: "org-older", slot: 2, reversed: false },
      { id: "3", tenant: "org-newer", slot: 1, reversed: false },
      { id: "4", tenant: "org-newer", slot: 2, reversed: true },
    ];
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at) values
          ('org-older', 'Antiga', 'loja-antiga', '2026-11-20T12:00:00Z'),
          ('org-newer', 'Nova', 'loja-nova', '2026-11-28T12:00:00Z')`;
      for (const tenant of ["org-older", "org-newer"]) {
        await sql`
          insert into store_connections (id, tenant_id, marketplace, external_shop_id, shop_name, connected_at)
          values (${tenant === "org-older" ? "00000000-0000-4000-8000-000000000501" : "00000000-0000-4000-8000-000000000502"},
            ${tenant}, 'shopee', ${`shop-${tenant}`}, 'Loja', now())`;
      }
      for (const sale of sales) {
        const store =
          sale.tenant === "org-older"
            ? "00000000-0000-4000-8000-000000000501"
            : "00000000-0000-4000-8000-000000000502";
        await sql`
          insert into orders (id, tenant_id, store_connection_id, external_order_id, status, total_cents,
            ordered_at, paid_at, reversed_at, free_sale_slot)
          values (${`00000000-0000-4000-8000-00000000060${sale.id}`}, ${sale.tenant}, ${store},
            ${`SH-${sale.id}`}, ${sale.reversed ? "cancelled" : "paid"}, 10000, now(), now(),
            ${sale.reversed ? new Date() : null}, ${sale.slot})`;
      }
    });

    await runMigrator(url);

    const rows = await withClient(
      url,
      (sql) => sql<{ externalOrderId: string; slot: number | null }[]>`
        select external_order_id as "externalOrderId", free_sale_slot as slot
        from orders order by external_order_id`,
    );
    expect(rows).toEqual([
      { externalOrderId: "SH-1", slot: null },
      { externalOrderId: "SH-2", slot: null },
      { externalOrderId: "SH-3", slot: 1 },
      { externalOrderId: "SH-4", slot: null },
    ]);
  });
  it("stop_held_ai_cover_retries leaves only publications held for the AI cover waiting for the reseller", async () => {
    const migration = journal.entries.find((entry) =>
      entry.tag.endsWith("_stop_held_ai_cover_retries"),
    );
    if (migration === undefined) throw new Error("stop_held_ai_cover_retries migration missing");
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, migration.idx - 1);
    const store = "00000000-0000-4000-8000-000000000701";
    const supplier = "00000000-0000-4000-8000-000000000702";
    const product = "00000000-0000-4000-8000-000000000703";
    const targets = [
      { id: "1", status: "pending", reason: AI_COVER_WAITING_REASON },
      { id: "2", status: "pending", reason: null },
      { id: "3", status: "error", reason: "A Shopee recusou o título." },
      { id: "4", status: "published", reason: null },
    ];
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at)
        values ('org-cover', 'Loja', 'loja-cover', now())`;
      await sql`
        insert into store_connections (id, tenant_id, marketplace, external_shop_id, shop_name, connected_at)
        values (${store}, 'org-cover', 'shopee', 'shop-cover', 'Loja', now())`;
      await sql`
        insert into suppliers (id, name, niche, state, city)
        values (${supplier}, 'Fornecedor', 'Teste', 'SP', 'Franca')`;
      await sql`
        insert into supplier_products (id, supplier_id, sku, title, cost_cents, suggested_price_cents, image_urls)
        values (${product}, ${supplier}, 'SKU-1', 'Produto', 1000, 2000, '{}')`;
      for (const target of targets) {
        // One listing per target: a listing has one target per store.
        const listing = `00000000-0000-4000-8000-00000000071${target.id}`;
        await sql`
          insert into listings (id, tenant_id, supplier_product_id, title, description, price_cents)
          values (${listing}, 'org-cover', ${product}, 'Produto', 'Descrição', 2000)`;
        await sql`
          insert into listing_targets (id, tenant_id, listing_id, store_connection_id, status, error_reason, idempotency_key)
          values (${`00000000-0000-4000-8000-00000000080${target.id}`}, 'org-cover', ${listing}, ${store},
            ${target.status}, ${target.reason}, ${`key-${target.id}`})`;
      }
    });

    await applyMigration(url, migration.tag);

    const rows = await withClient(
      url,
      (sql) => sql<{ status: string; reason: string | null }[]>`
        select status, error_reason as reason from listing_targets order by id`,
    );
    expect(rows).toEqual([
      { status: "error", reason: COVER_CHOICE_NEEDED_REASON },
      { status: "pending", reason: null },
      { status: "error", reason: "A Shopee recusou o título." },
      { status: "published", reason: null },
    ]);
  });

  it("close_held_ai_cover_listings ends only the publications held for the AI cover", async () => {
    const migration = journal.entries.find((entry) =>
      entry.tag.endsWith("_close_held_ai_cover_listings"),
    );
    if (migration === undefined) throw new Error("close_held_ai_cover_listings migration missing");
    const url = await throwawayDatabase();
    await applyMigrationsUpTo(url, migration.idx - 1);
    const store = "00000000-0000-4000-8000-000000000721";
    const supplier = "00000000-0000-4000-8000-000000000722";
    const product = "00000000-0000-4000-8000-000000000723";
    const heldGroup = "00000000-0000-4000-8000-000000000724";
    const titleRefused = "A Shopee recusou o título.";
    const target = { group: null, externalId: null, creationStartedAt: null };
    const targets = [
      { ...target, status: "pending", reason: AI_COVER_WAITING_REASON },
      { ...target, status: "error", reason: COVER_CHOICE_NEEDED_REASON },
      { ...target, status: "error", reason: COVER_CHOICE_NEEDED_REASON, group: heldGroup },
      { ...target, status: "pending", reason: null, group: heldGroup },
      { ...target, status: "error", reason: titleRefused },
      { ...target, status: "pending", reason: null },
      { ...target, status: "published", reason: null, externalId: "MLB1" },
      { ...target, status: "error", reason: COVER_CHOICE_NEEDED_REASON, externalId: "MLB2" },
      {
        ...target,
        status: "error",
        reason: COVER_CHOICE_NEEDED_REASON,
        creationStartedAt: new Date(),
      },
    ];
    await withClient(url, async (sql) => {
      await sql`
        insert into organization (id, name, slug, created_at)
        values ('org-close', 'Loja', 'loja-close', now())`;
      await sql`
        insert into store_connections (id, tenant_id, marketplace, external_shop_id, shop_name, connected_at)
        values (${store}, 'org-close', 'shopee', 'shop-close', 'Loja', now())`;
      await sql`
        insert into suppliers (id, name, niche, state, city)
        values (${supplier}, 'Fornecedor', 'Teste', 'SP', 'Franca')`;
      await sql`
        insert into supplier_products (id, supplier_id, sku, title, cost_cents, suggested_price_cents, image_urls)
        values (${product}, ${supplier}, 'SKU-1', 'Produto', 1000, 2000, '{}')`;
      for (const [index, row] of targets.entries()) {
        // One listing per target: a listing has one target per store.
        const listing = `00000000-0000-4000-8000-00000000073${index}`;
        await sql`
          insert into listings (id, tenant_id, supplier_product_id, title, description, price_cents)
          values (${listing}, 'org-close', ${product}, 'Produto', 'Descrição', 2000)`;
        await sql`
          insert into listing_targets (id, tenant_id, listing_id, store_connection_id, status, error_reason,
            shopee_group_id, external_id, creation_started_at, idempotency_key)
          values (${`00000000-0000-4000-8000-00000000074${index}`}, 'org-close', ${listing}, ${store},
            ${row.status}, ${row.reason}, ${row.group}, ${row.externalId}, ${row.creationStartedAt},
            ${`key-${index}`})`;
      }
    });

    await applyMigration(url, migration.tag);

    const rows = await withClient(
      url,
      (sql) => sql<{ status: string; reason: string | null; closed: boolean }[]>`
        select status, error_reason as reason, closed_at is not null as closed
        from listing_targets order by id`,
    );
    const ended = { status: "error", reason: CLOSED_LISTING_REASON, closed: true };
    const untouched = targets
      .slice(4)
      .map(({ status, reason }) => ({ status, reason, closed: false }));
    expect(rows).toEqual([ended, ended, ended, ended, ...untouched]);
  });
});

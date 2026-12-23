import { listingDescriptionSchema, listingTitleSchema } from "@sellbridge/shared/schemas";
import { FieldApi, FormApi } from "@tanstack/react-form";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listingFormSchema, type ListingFormValues } from "@/features/listings/listing-form-schema";

vi.mock("@/features/listing-ai/listing-ai.functions", () => ({}));
vi.mock("@/features/listings/listings.functions", () => ({}));
const { textCanGoOut } = await import("./text-step");

const focus = vi.fn<(id: string) => void>();

beforeEach(() => {
  focus.mockClear();
  vi.stubGlobal("document", { getElementById: (id: string) => ({ focus: () => focus(id) }) });
});

/** The publish form with no store chosen yet, as an account with several stores opens it. */
function openForm(title: string) {
  const defaultValues: ListingFormValues = {
    title,
    description: "Blusa de tricô canelada, tamanho único.",
    price: "49,90",
    priceChoice: "custom",
    storeConnectionIds: [],
    aiPhotos: [],
    ownCoverFile: null,
    shopeeAnswers: [],
  };
  const form = new FormApi({ defaultValues, validators: { onSubmit: listingFormSchema } });
  form.mount();
  new FieldApi({ form, name: "title", validators: { onSubmit: listingTitleSchema } }).mount();
  new FieldApi({
    form,
    name: "description",
    validators: { onSubmit: listingDescriptionSchema },
  }).mount();
  new FieldApi({ form, name: "storeConnectionIds" }).mount();
  return form;
}

describe("textCanGoOut", () => {
  it("goes on without marking the store of the next step as missing", async () => {
    const form = openForm("Blusa canelada verde");

    const canGoOut = await textCanGoOut(form);

    expect(canGoOut).toBe(true);
    expect(form.getFieldMeta("storeConnectionIds")?.errors).toEqual([]);
  });

  it("stops on a title too short and goes on once it is fixed", async () => {
    const form = openForm("curto");

    const before = await textCanGoOut(form);
    form.setFieldValue("title", "Blusa canelada verde");
    const after = await textCanGoOut(form);

    expect([before, after]).toEqual([false, true]);
    expect(focus).toHaveBeenCalledExactlyOnceWith("title");
  });
});

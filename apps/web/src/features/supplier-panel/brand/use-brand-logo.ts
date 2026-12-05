import { readJsonBody } from "@sellbridge/shared/http-body";
import { useState } from "react";
import { z } from "zod";
import { postMultipart } from "@/features/support/upload";
import { errorMessage } from "@/lib/errors";
import { tabProfileHeaders } from "@/lib/tab-profile";

const LOGO_ENDPOINT = "/api/fornecedor/marca/logo";
const savedLogoSchema = z.object({ logoUrl: z.url() });
const apiErrorSchema = z.object({ error: z.string() });

async function sendLogo(file: File): Promise<string> {
  const formData = new FormData();
  formData.set("file", file);
  const parsed = savedLogoSchema.safeParse(await postMultipart(LOGO_ENDPOINT, formData));
  if (!parsed.success) {
    throw new Error("O logo não foi salvo. Tente enviar de novo.");
  }
  return parsed.data.logoUrl;
}

async function deleteLogo(): Promise<void> {
  const response = await fetch(LOGO_ENDPOINT, { method: "DELETE", headers: tabProfileHeaders() });
  if (response.ok) {
    return;
  }
  const parsed = apiErrorSchema.safeParse(await readJsonBody(response));
  throw new Error(
    parsed.success
      ? parsed.data.error
      : "O logo continua na marca. Confira a internet e toque em Remover logo de novo.",
  );
}

type LogoActivity = "idle" | "sending" | "removing";

/**
 * Sends or removes the brand logo right away (it does not wait for the brand's save bar) and
 * keeps what the field shows: the busy state, the last result and the error in pt-BR.
 */
export function useBrandLogo(initialLogoUrl: string | null) {
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl);
  const [activity, setActivity] = useState<LogoActivity>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function run(next: LogoActivity, action: () => Promise<string | null>, done: string) {
    setActivity(next);
    setError(null);
    setNotice(null);
    try {
      setLogoUrl(await action());
      setNotice(done);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setActivity("idle");
    }
  }

  return {
    logoUrl,
    activity,
    error,
    notice,
    upload: (file: File) => run("sending", () => sendLogo(file), "Logo salvo."),
    remove: () =>
      run(
        "removing",
        async () => {
          await deleteLogo();
          return null;
        },
        "Logo removido. O catálogo mostra as iniciais da marca.",
      ),
  };
}

export type BrandLogoState = ReturnType<typeof useBrandLogo>;

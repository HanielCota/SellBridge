import { AltArrowDownIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";

const QUESTIONS: readonly { question: string; answer: string }[] = [
  {
    question: "Posso trocar de plano depois?",
    answer:
      "Quando quiser. Subir vale na hora e você paga só a diferença até a próxima mensalidade. Descer vale a partir da próxima mensalidade.",
  },
  {
    question: "O que acontece se eu passar do limite?",
    answer:
      "Nada sai do ar: suas lojas e anúncios continuam funcionando. Só não dá para conectar lojas novas ou publicar anúncios novos até subir de plano.",
  },
  {
    question: "Como eu pago?",
    answer:
      "Todo mês, no cartão ou por Pix. No cartão você digita os dados uma vez na página segura do Asaas e a mensalidade renova sozinha; no Pix você paga aqui mesmo, com o QR code ou o código, e todo mês chega um Pix novo no seu e-mail.",
  },
  {
    question: "E se eu me arrepender?",
    answer:
      "Cancele quando quiser, sem multa. Se for a primeira mensalidade e você pagou há 7 dias ou menos, devolvemos o valor. Depois disso, o plano vale até o fim do mês pago e não renova.",
  },
];

/** The doubts that stop a reseller before paying, answered where the button is. */
export function BillingFaq() {
  return (
    <section aria-labelledby="billing-faq-title" className="space-y-5">
      <h2 id="billing-faq-title" className="section-title text-xl">
        Perguntas frequentes
      </h2>
      <div className="surface-card divide-y divide-border rounded-3xl bg-card">
        {QUESTIONS.map((item) => (
          <details key={item.question} className="group px-5 sm:px-6">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 font-medium [&::-webkit-details-marker]:hidden">
              {item.question}
              <Icon
                icon={AltArrowDownIcon}
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </summary>
            <p className="max-w-2xl pb-5 text-muted-foreground">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

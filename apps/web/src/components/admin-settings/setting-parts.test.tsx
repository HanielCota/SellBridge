import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SaveSettingButton } from "./setting-parts";

function render(state: { changed: boolean; pending?: boolean; blocked?: boolean }): string {
  return renderToStaticMarkup(
    <SaveSettingButton
      label="Salvar regras"
      changed={state.changed}
      pending={state.pending ?? false}
      {...(state.blocked === undefined ? {} : { blocked: state.blocked })}
      onSave={() => undefined}
    />,
  );
}

function buttonTag(markup: string): string {
  return /<button[^>]*>/.exec(markup)?.[0] ?? "";
}

describe("the save button of a setting card", () => {
  it("offers the action in the action colour when something changed", () => {
    const markup = render({ changed: true });

    expect(markup).toContain(">Salvar regras<");
    expect(buttonTag(markup)).not.toContain(' disabled=""');
    expect(buttonTag(markup)).toContain('data-variant="default"');
  });

  it("says there is nothing to save, disabled, when nothing changed", () => {
    const markup = render({ changed: false });

    expect(markup).toContain(">Sem alterações<");
    expect(buttonTag(markup)).toContain(' disabled=""');
    // The default variant keeps a disabled button readable instead of fading it out.
    expect(buttonTag(markup)).toContain('data-variant="default"');
  });

  it("shows the save in progress and blocks a second click", () => {
    const markup = render({ changed: true, pending: true });

    expect(markup).toContain(">Salvando…<");
    expect(buttonTag(markup)).toContain(' disabled=""');
  });

  it("keeps the action name but blocks saving while another reason holds it", () => {
    const markup = render({ changed: true, blocked: true });

    expect(markup).toContain(">Salvar regras<");
    expect(buttonTag(markup)).toContain(' disabled=""');
  });
});

import { expect, type Page } from "@playwright/test";

// All ribbon pages are mounted, including inactive tabs and controls which
// only appear after an object is selected. Inspect those controls too.
export async function checkToolbarIcons(page: Page) {
  await page.locator(".office-tool-page").first().waitFor({ state: "attached" });
  const problems = await page.locator(".office-ribbon-sections, .office-tool-page, .editor-toolbar").evaluateAll(groups => {
    const errors: string[] = [];
    const categories = new Map<string, string>();
    for (const group of groups) {
      const section = group.getAttribute("aria-label") || group.className;
      const seen = new Map<string, string>();
      for (const control of group.querySelectorAll("button, .office-icon-control")) {
        const icon = control.querySelector("svg");
        if (!icon && !control.matches(".office-icon-action, .office-icon-control, .office-ribbon-section")) continue;
        const label = control.getAttribute("aria-label") || control.querySelector("input,select")?.getAttribute("aria-label")
          || control.getAttribute("title") || control.textContent?.trim();
        if (!label || !icon?.firstElementChild || icon.closest('[data-glyph="unknown"]')) {
          errors.push(section + " missing icon or label for " + label);
          continue;
        }
        // Compare the drawing itself. Two named icons may still share a path.
        const drawing = icon.innerHTML.replace(/\s+/g, " ").trim();
        if (group.matches(".office-ribbon-sections")) categories.set(drawing, label);
        else if (categories.has(drawing)) errors.push("Tab " + categories.get(drawing) + " = " + label);
        if (seen.has(drawing)) errors.push(section + " / " + seen.get(drawing) + " = " + label);
        seen.set(drawing, label);
      }
      if (!seen.size) errors.push(section + " has no icons");
    }
    return errors;
  });
  expect(problems).toEqual([]);
  const picker = page.locator(".office-tool-pager select");
  if (await picker.count()) {
    const position = await picker.evaluate((node: HTMLSelectElement) => (node.selectedIndex + 1) + "/" + node.options.length);
    await expect(page.locator(".office-tool-position")).toHaveText(position);
  }
}

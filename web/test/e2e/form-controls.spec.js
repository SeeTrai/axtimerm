// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from './fixtures.js';

// Every text box, number box, select, text area and search box shares one look (base.css), so a
// form like New driver doesn't mix short native selects with tall text boxes. Checked in every
// theme, since the high-contrast themes change border width and type size.
const THEMES = ['light', 'dark', 'sun', 'contrast'];

/** The box model of a control, as the person sees it. */
function look(el) {
  const s = getComputedStyle(el);
  return {
    height: Math.round(el.getBoundingClientRect().height),
    borderWidth: s.borderTopWidth,
    borderColor: s.borderTopColor,
    borderStyle: s.borderTopStyle,
    radius: s.borderTopLeftRadius,
    background: s.backgroundColor,
    paddingLeft: s.paddingLeft,
    fontSize: s.fontSize,
    fontWeight: s.fontWeight,
  };
}

for (const theme of THEMES) {
  test(`form controls look the same in the ${theme} theme`, async ({ page, outsideRequests }) => {
    await page.addInitScript((choice) => localStorage.setItem('axt-theme', choice), theme);
    await page.goto('/dev/ui');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const form = page.getByTestId('kit-form');

    const text = await form.getByLabel('Text field').evaluate(look);
    const select = await form.getByLabel('Select field', { exact: true }).evaluate(look);
    const number = await form.getByLabel('Number box').evaluate(look);
    const plainInput = await form.getByLabel('Plain text box').evaluate(look);
    const plainSelect = await form.getByLabel('Plain select').evaluate(look);
    const textarea = await form.getByLabel('Text area').evaluate(look);
    // The search box draws its border on the wrapper; the input inside is bare.
    const search = await form.locator('.search-field').evaluate(look);

    for (const other of [select, number, plainInput, plainSelect]) expect(other).toEqual(text);
    for (const other of [textarea, search]) {
      expect(other.borderWidth).toBe(text.borderWidth);
      expect(other.borderColor).toBe(text.borderColor);
      expect(other.radius).toBe(text.radius);
      expect(other.background).toBe(text.background);
      expect(other.fontWeight).toBe(text.fontWeight);
    }
    expect(search.height).toBe(text.height);
    expect(textarea.height).toBeGreaterThanOrEqual(text.height);
    expect(text.height).toBeGreaterThanOrEqual(44);

    // An input, a select and a button on one row are the same height (on a phone they may wrap).
    const row = form.getByTestId('kit-inline');
    const boxes = await Promise.all(
      ['Plain text box', 'Plain select'].map((name) => row.getByLabel(name).boundingBox()),
    );
    const button = await row.getByRole('button', { name: 'Button' }).boundingBox();
    expect(Math.round(boxes[1].height)).toBe(Math.round(boxes[0].height));
    expect(Math.round(button.height)).toBe(Math.round(boxes[0].height));

    // The error border and the focus ring are the same on every kind of control.
    const invalid = await form.getByLabel('Field with an error').evaluate(look);
    expect(invalid.borderColor).not.toBe(text.borderColor);
    const ring = async (locator) => {
      await locator.focus();
      return locator.evaluate((el) => {
        const s = getComputedStyle(el);
        return `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`;
      });
    };
    const textRing = await ring(form.getByLabel('Text field'));
    expect(textRing).toMatch(/^solid/);
    expect(await ring(form.getByLabel('Select field', { exact: true }))).toBe(textRing);
    expect(await ring(form.getByLabel('Text area'))).toBe(textRing);
    await form.getByLabel('Search field').focus();
    expect(
      await form
        .locator('.search-field')
        .evaluate(
          (el) =>
            `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth} ${getComputedStyle(el).outlineColor}`,
        ),
    ).toBe(textRing);

    // Checkboxes and radios are the same size and sit centred on their label text.
    const checks = await form.locator('label.check:not(.check-top)').evaluateAll((labels) =>
      labels.map((label) => {
        const box = label.querySelector('input').getBoundingClientRect();
        const row = label.getBoundingClientRect();
        return {
          size: Math.round(box.width),
          offCentre: Math.abs(box.top + box.height / 2 - (row.top + row.height / 2)),
        };
      }),
    );
    expect(checks.length).toBeGreaterThanOrEqual(3);
    for (const check of checks) {
      expect(check.size).toBe(checks[0].size);
      expect(check.offCentre).toBeLessThanOrEqual(1);
    }
    expect(outsideRequests).toEqual([]);
  });
}

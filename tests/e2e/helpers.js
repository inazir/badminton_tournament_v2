const groups = { tournaments:"setup", categories:"setup", participants:"setup", groups:"setup", fixtures:"play", standings:"play", playoffs:"play", dashboard:"public", settings:"settings" };
async function openTab(page, tabId) {
  await page.evaluate(() => document.activeElement?.blur());
  const tab = page.locator(`nav button[data-tab="${tabId}"]`);
  if (!(await tab.isVisible())) await page.locator(`.nav-groups button[data-go="${groups[tabId]}"]`).click();
  if (await tab.isVisible()) await tab.click();
}
module.exports = { openTab };

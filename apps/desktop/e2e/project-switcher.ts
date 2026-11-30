import { expect, type Page } from "@playwright/test";

/**
 * Opened via the custom titlebar project switcher. The native 当前项目 <select>
 * was removed from the toolbar, so e2e must drive the top-bar switcher instead.
 *
 * 切换器不渲染 project_id（App.tsx:2588 的 option 只有 role="option"、项目名与状态），
 * 因此这里先用 project_id 取回项目名，再按 role/name 精确定位对应 option。
 * 签名保持不变：27 个调用点仍按 project_id 调用。
 */
export async function selectProject(page: Page, projectId: string): Promise<void> {
  const name = await page.evaluate(
    (id: string) => window.desktop.getProject(id as never).then(project => project.name),
    projectId
  );
  await page.getByRole("button", { name: "切换项目" }).click();
  const listbox = page.getByRole("listbox", { name: "选择项目" });
  try {
    await listbox.getByRole("option").filter({ has: page.getByText(name, { exact: true }) }).click();
  } catch (error) {
    const shown = await listbox.getByRole("option").allInnerTexts().catch(() => []);
    throw new Error(`项目切换器未列出项目「${name}」(${projectId})；当前可见：${shown.join(" / ") || "(无)"}`, { cause: error });
  }
}

/** Opens the project management dialog from the titlebar switcher dropdown. */
export async function openProjectManagement(page: Page): Promise<void> {
  await page.getByRole("button", { name: "切换项目" }).click();
  await page.getByRole("listbox", { name: "选择项目" }).getByRole("menuitem", { name: "项目管理" }).click();
}

/** Asserts the given project name is shown in the titlebar switcher.
 * The titlebar refreshes via a 1500ms polling refresh, so allow time for
 * e2e-created projects to be picked up.
 */
export async function expectCurrentProject(page: Page, name: string, timeout = 15_000): Promise<void> {
  await expect(page.locator(".titlebar-project-name")).toHaveText(name, { timeout });
}

/** Creates a project in the already-open 项目管理 dialog and waits until active. */
export async function createProjectInDialog(page: Page, name: string, ratio?: string): Promise<void> {
  await page.getByLabel("新项目名称").fill(name);
  if (ratio) {
    await page.getByLabel("新建项目画布比例").selectOption(ratio);
  }
  const dialog = page.getByRole("dialog", { name: "项目管理" });
  await dialog.getByRole("button", { name: "新建项目", exact: true }).click();
  await expectCurrentProject(page, name, 30_000);
  if (await dialog.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
  }
}

/** Opens the 预览设置 popover if not already open. */
export async function openPreviewSettings(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "预览设置" });
  if (await dialog.isVisible().catch(() => false)) return;
  await page.getByRole("button", { name: "预览设置" }).click();
  await expect(dialog).toBeVisible({ timeout: 10_000 });
}

/** Opens an item under the Vortex Cut 主菜单 popover by category tab and item name. */
export async function openBrandMenuAction(page: Page, category: string, itemName: string): Promise<void> {
  await page.getByRole("button", { name: "Vortex Cut 主菜单" }).click();
  const dialog = page.getByRole("dialog", { name: "Vortex Cut 主菜单" });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole("tab", { name: category, exact: true }).click();
  const exactLabel = new RegExp(`^${itemName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  await dialog
    .getByRole("menuitem")
    .filter({ has: page.locator(".menu-item-label", { hasText: exactLabel }) })
    .first()
    .click();
}

/** Parses SMPTE timecode (MM:SS:FF for <1h or HH:MM:SS:FF for >=1h) into microseconds. */
export function parseSmpteTimecodeUs(text: string, fps = 30): number | null {
  const parts = text.trim().split(":").map(Number);
  if (parts.some(Number.isNaN)) return null;
  if (parts.length === 3) {
    return ((parts[0]! * 60 + parts[1]!) * 1_000_000) + Math.round(parts[2]! * 1_000_000 / fps);
  }
  if (parts.length === 4) {
    return ((parts[0]! * 3600 + parts[1]! * 60 + parts[2]!) * 1_000_000) + Math.round(parts[3]! * 1_000_000 / fps);
  }
  return null;
}

/** Opens the context menu on an empty area of the timeline canvas. */
export async function openTimelineEmptyContextMenu(page: Page): Promise<void> {
  const canvas = page.locator('canvas[aria-label="时间线画布"]');
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("timeline canvas boundingBox unavailable");
  await canvas.click({
    button: "right",
    position: { x: Math.max(20, Math.floor(box.width - 24)), y: Math.max(24, Math.floor(box.height - 16)) },
  });
  await expect(page.getByRole("menu").first()).toBeVisible({ timeout: 5_000 });
}

/** Adds a timeline track via the timeline canvas empty-area context menu. */
export async function addTimelineTrack(page: Page, kindLabel: "视频轨道" | "文本轨道"): Promise<void> {
  await openTimelineEmptyContextMenu(page);
  const addItem = page.getByRole("menuitem", { name: "添加轨道" });
  await expect(addItem).toBeVisible({ timeout: 5_000 });
  await addItem.hover();
  await addItem.click();
  const subItem = page.getByRole("menuitem", { name: kindLabel, exact: true });
  await expect(subItem).toBeVisible({ timeout: 5_000 });
  await subItem.click();
}

/** Returns the viewport vertical center of a timeline track head (or fallback offset). */
export async function timelineTrackCenterY(page: Page, trackId: string, fallbackOffset = 112): Promise<number> {
  return page.evaluate(({ id, fallback }) => {
    const head = document.querySelector(`.timeline-track-head[data-track-id="${id}"]`)?.getBoundingClientRect();
    if (head && head.height > 0) return head.top + head.height / 2;
    const canvas = document.querySelector('canvas[aria-label="时间线画布"]')?.getBoundingClientRect();
    if (!canvas) throw new Error("timeline canvas missing");
    return canvas.top + Math.min(fallback, canvas.height - 8);
  }, { id: trackId, fallback: fallbackOffset });
}

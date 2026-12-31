const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const MAX_STEPS = 12;
const MAX_TEXT = 5000;

function assertAllowedUrl(raw, allowedHosts) {
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("Only HTTPS navigation is allowed");
  const host = url.hostname.toLowerCase();
  const allowed = allowedHosts.some(item => {
    const rule = String(item).toLowerCase();
    return host === rule || host.endsWith("." + rule);
  });
  if (!allowed) throw new Error(`Host not in allowedHosts: ${host}`);
  if (url.username || url.password) throw new Error("URLs containing credentials are not allowed");
  return url;
}

async function main() {
  const task = JSON.parse(fs.readFileSync(path.join(__dirname, "task.json"), "utf8"));
  const outputDir = path.join(__dirname, "output");
  fs.mkdirSync(outputDir, { recursive: true });

  if (!Array.isArray(task.allowedHosts) || task.allowedHosts.length === 0) {
    throw new Error("task.allowedHosts must contain at least one hostname");
  }
  if (!Array.isArray(task.steps) || task.steps.length === 0 || task.steps.length > MAX_STEPS) {
    throw new Error(`task.steps must contain 1-${MAX_STEPS} steps`);
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const results = [];

  // Restrict every browser request to explicitly approved hosts.
  await page.route("**/*", async route => {
    try {
      const url = new URL(route.request().url());
      const host = url.hostname.toLowerCase();
      const allowed = url.protocol === "https:" && task.allowedHosts.some(item => {
        const rule = String(item).toLowerCase();
        return host === rule || host.endsWith("." + rule);
      });
      if (allowed) await route.continue();
      else await route.abort("blockedbyclient");
    } catch {
      await route.abort("blockedbyclient");
    }
  });

  try {
    for (let index = 0; index < task.steps.length; index++) {
      const step = task.steps[index];
      const entry = { index: index + 1, action: step.action, ok: false };
      try {
        switch (step.action) {
          case "goto": {
            const url = assertAllowedUrl(step.url, task.allowedHosts);
            const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30000 });
            entry.status = response ? response.status() : null;
            entry.url = page.url();
            entry.title = await page.title();
            entry.ok = Boolean(response && response.ok());
            break;
          }
          case "click": {
            if (!step.selector || typeof step.selector !== "string") throw new Error("click requires selector");
            await page.locator(step.selector).first().click({ timeout: 10000 });
            entry.url = page.url();
            entry.title = await page.title();
            entry.ok = true;
            break;
          }
          case "fill": {
            if (!step.selector || typeof step.selector !== "string" || typeof step.value !== "string") {
              throw new Error("fill requires selector and string value");
            }
            const locator = page.locator(step.selector).first();
            const type = await locator.getAttribute("type");
            if (String(type).toLowerCase() === "password") throw new Error("Password fields are not supported");
            await locator.fill(step.value.slice(0, 1000), { timeout: 10000 });
            entry.ok = true;
            break;
          }
          case "extract": {
            const selector = step.selector || "body";
            const locator = page.locator(selector).first();
            const count = await page.locator(selector).count();
            if (count === 0) throw new Error(`No element matched selector: ${selector}`);
            entry.text = (await locator.innerText({ timeout: 10000 })).slice(0, MAX_TEXT);
            entry.ok = true;
            break;
          }
          case "wait": {
            if (!step.selector) throw new Error("wait requires selector");
            await page.locator(step.selector).first().waitFor({ state: "visible", timeout: 15000 });
            entry.ok = true;
            break;
          }
          case "screenshot": {
            const name = `step-${index + 1}.png`;
            await page.screenshot({ path: path.join(outputDir, name), fullPage: true });
            entry.file = name;
            entry.ok = true;
            break;
          }
          default:
            throw new Error(`Unsupported action: ${step.action}`);
        }
      } catch (error) {
        entry.error = String(error.message || error).slice(0, 500);
        results.push(entry);
        const failedResult = {
          ok: false,
          task: task.name || "browser-task",
          failedStep: index + 1,
          finalUrl: page.url(),
          results,
          completedAt: new Date().toISOString()
        };
        fs.writeFileSync(path.join(outputDir, "result.json"), JSON.stringify(failedResult, null, 2));
        console.error(JSON.stringify(failedResult, null, 2));
        throw new Error(`Step ${index + 1} failed: ${entry.error}`);
      }
      results.push(entry);
    }

    const finalResult = {
      ok: results.every(item => item.ok),
      task: task.name || "browser-task",
      finalUrl: page.url(),
      finalTitle: await page.title(),
      results,
      completedAt: new Date().toISOString()
    };
    fs.writeFileSync(path.join(outputDir, "result.json"), JSON.stringify(finalResult, null, 2));
    console.log(JSON.stringify(finalResult, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

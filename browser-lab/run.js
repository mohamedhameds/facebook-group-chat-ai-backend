const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const taskPath = path.join(__dirname, "task.json");
  const outputDir = path.join(__dirname, "output");
  fs.mkdirSync(outputDir, { recursive: true });

  const task = JSON.parse(fs.readFileSync(taskPath, "utf8"));
  const target = new URL(task.url);

  // Deliberately narrow allowlist for this first proof of concept.
  if (target.protocol !== "https:" || target.hostname !== "example.com") {
    throw new Error("This initial test only permits https://example.com");
  }

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  try {
    const response = await page.goto(target.href, {
      waitUntil: "domcontentloaded",
      timeout: 30000
    });

    const result = {
      ok: Boolean(response && response.ok()),
      status: response ? response.status() : null,
      url: page.url(),
      title: await page.title(),
      text: (await page.locator("body").innerText()).slice(0, 4000),
      capturedAt: new Date().toISOString()
    };

    await page.screenshot({
      path: path.join(outputDir, "example-com.png"),
      fullPage: true
    });
    fs.writeFileSync(
      path.join(outputDir, "result.json"),
      JSON.stringify(result, null, 2)
    );

    if (!result.ok) {
      throw new Error(`Target returned HTTP ${result.status}`);
    }
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

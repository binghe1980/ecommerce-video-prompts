![Ecommerce Video Prompt Workbench: turn product benefits into sales scripts and storyboards](assets/banner.png)

# Ecommerce Video Prompt Workbench

**Turn real product information into purchase-driven scripts, storyboards, and AI video prompts.**

[简体中文](README.md) · [Download the ZIP](https://github.com/binghe1980/ecommerce-video-prompts/releases/latest) · [Installation guide](docs/INSTALL.en.md) · [License](LICENSE)

A Codex plugin for merchants, ecommerce operators, and content creators. Provide product descriptions, reference pages, or product / person / scene images. The workbench helps plan content, compare concepts, refine shots, and deliver detailed text prompts.

**Text only: it does not generate, play, edit, or publish videos.** The banner is a conceptual product illustration, not a screenshot of a real merchant's project.

## Why this exists

A useful sales video needs more than attractive imagery: who is it for, where does the product fit, why should someone buy it, and what makes the opening worth watching?

This workbench brings those decisions into a guided flow: purchase reasons first, scripts and shots next, executable video prompts last. You can review and refine proposals without filling out a complicated strategy form upfront.

## Features

| Feature | What it helps you do |
| --- | --- |
| Product-grounded claims | Connect selling points to supplied material. Missing support stays explicit; the tool should not invent specifications, promotions, or results. |
| Benefits × audience × scenario | Organize functional, outcome, emotional, trust, and differentiation angles into understandable purchase reasons. |
| Multiple concepts | Request 1–6 proposals using promotion, pain-point, story, scenario, recommendation, or evidence-led structures when the material supports them. |
| Flexible scripts and timing | Allocate time based on speech and demonstration needs. A full video is usually under a minute; each generation segment is at most 15 seconds and may contain shorter shots. |
| Precise image references | Distinguish product, person, and scene images; preview references and align objects with individual shots using labels such as `@图片1`. Missing assets remain placeholders. |
| Detailed prompts | Specify subjects, product appearance, setting, actions, camera movement, timing, dialogue, and constraints—not just “cinematic” adjectives. |
| Intent annotations | Explain what each segment should communicate and why, so you can judge tone and direction. |
| Targeted refinement and reuse | Edit one concept, script segment, or prompt. Keep multiple creations for one product and manage different products separately. |
| Whole-video and segment delivery | Two views of the same content, with copying and Markdown / TXT export. |
| Codex-native workflow | Use the launching task's saved model settings and your existing Codex account. No separate third-party API key is required. |

Light and dark themes, top-level concept tabs, and time-range segment tabs help keep longer content manageable.

### Product walkthrough

An 8-minute 16-second walkthrough with Chinese narration, covering product information, script proposals, prompts, and export. The embedded version is optimized for quick loading; [download the 1080p version](https://github.com/binghe1980/ecommerce-video-prompts/releases/download/v0.5.9/product-demo-1080p.mp4) for finer interface details.

https://github.com/user-attachments/assets/68435d83-5813-4000-aac7-a82d4f12d07f

## Three steps

**Product information → Script proposals → Prompts and export**

1. **Provide material.** Add the product name and a short description, then optionally attach reference pages and product / person / scene images with their intended roles. Sparse input can be a starting point, but does not authorize invented product facts.
2. **Choose scripts.** AI organizes selling points, develops concepts, and drafts scripts in the background. Select proposals, review narration and shots, save manual edits, or ask AI to refine only one proposal or segment. If you only need scripts, check and download them here.
3. **Take the prompts.** Refine prompts, review references and intent, complete content checks, then copy or export. Upload the corresponding material and paste the prompts into your chosen video platform yourself.

Return to completed creations whenever needed. Browsing and switching views do not submit drafts. Explicit saves or regeneration affect downstream content; viewing a result does not overwrite it.

## Download and install

**Download `ecommerce-prompts-v0.5.9.zip` from Releases. GitHub's automatic “Source code (zip)” is not the end-user installation package.**

Requirements: macOS, a signed-in Codex desktop app, and Node.js 22.12 or later. Windows has not been validated and is not claimed as supported.

1. Extract the ZIP and keep the entire outer folder in a durable location.
2. Attach that folder to a new Codex desktop task and send:

   > Read the installation instructions in this folder and install Ecommerce Video Prompt Workbench. Check the package and Node.js first. Use the Codex desktop app's bundled installation commands; do not install a separate CLI. If the plugin already exists, back it up and ask me before updating. Preserve other plugins and my product data. Verify the installed name, version, and source afterward.

3. Confirm the scoped installation when prompted. Refresh the plugin list, restart Codex if needed, then start a new task, select the plugin, and ask:

   > Open the Ecommerce Video Prompt Workbench and start a product project.

4. Choose a folder for your product work. Reopen from the same folder to continue previous creations.

Plugin Development Master is not required on the recipient's computer. See the [installation guide](docs/INSTALL.en.md) for details and technical commands.

## Data and privacy

- The release starts empty. No developer test products, uploaded images, conversations, or account material are included.
- Projects and imported copies are stored in `.workbench-data/` inside your chosen workspace; runtime information lives in `.runtime/`. Do not store product data inside the plugin installation folder.
- **This is not offline AI.** Generation and AI checks send relevant product text and images to the model service used by Codex. Ensure you have permission to use the material and avoid unnecessary personal information or trade secrets.
- The plugin uses your desktop account capability without asking you to paste login tokens. It does not upload your product data to this GitHub repository.
- If a page is unavailable or requires login, paste the product text instead. The plugin does not bypass access restrictions.

## Boundaries and FAQ

**Is every video 15 seconds?** No. That is the product's per-generation-segment limit, not the full video's duration or a claim about a video model's limits. A full video can contain several segments. Check your chosen model's actual capabilities before attempting one-pass generation.

**Is it limited to Seedance?** Reference formatting prioritizes Seedance-style workflows and a generic format is also available. Verify reference labels, duration limits, and upload controls on the destination platform. This plugin does not call video-generation models.

**Is generation instant?** No guarantee. Model selection, reasoning settings, images, proposal count, output length, and network conditions affect latency. Request fewer proposals or refine one segment. Existing Codex usage limits still apply; this is not a promise of unlimited or free generation.

**Does it guarantee sales or platform approval?** No. It helps organize content; it does not replace product verification, rights checks, platform-policy review, or real advertising tests.

The application UI and primary workflow are Chinese-first. This English README does not imply an English UI. Automated checks and empty-workspace smoke tests do not replace installation, login, and real-generation acceptance on the recipient's computer.

## Source and feedback

The public tree contains core source code and an installable runtime, without developer test data or the original development history. Source checks:

```bash
npm ci
npm run check
npm run build
```

Building the source does not install the plugin. End users should use the Release ZIP. For feedback, open an [issue](https://github.com/binghe1980/ecommerce-video-prompts/issues) with the version, reproduction steps, and redacted screenshots. **Do not upload private product material, tokens, complete workspaces, or account configuration.**

## License

**[Anthropic exclusion](LICENSE)** — Anthropic, PBC, its affiliates and those acting on their behalf receive no rights, including for scraping, retention, training or evaluation. Independent users may still choose Claude, Claude Code or other tools for their own permitted uses.

**Internal merchant use is allowed. Turning the plugin itself into a paid offering is not.**

- Allowed: learning, personal use and internal merchant use to create content for your own products.
- Prohibited without separate written permission: resale, paid distribution, paid deployment, or repackaging into paid products or services.
- Free sharing or modified copies must retain the license, copyright and attribution, and identify modifications.

See [LICENSE](LICENSE) for the complete terms. This is a custom restrictive license, not an OSI-approved open-source license. Public visibility is not unrestricted commercial permission. Third-party components retain their original licenses; see [third-party notices](ecommerce-prompts/THIRD-PARTY-NOTICES.txt).

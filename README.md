# Applied AI for leadership operations

Working tools for the jobs a Chief of Staff does every week: board papers, morning briefings, AI risk sign-off and keeping leaders informed. Each one started as a real problem in an executive office at a global bank and is rebuilt here on fictional data so anyone can try it.

**Live site:** https://mk-does-ai.github.io/applied-ai-leadership-ops/
**Full portfolio:** https://khazma.framer.ai

## The tools

| Tool | What it does | Try it | Code |
|---|---|---|---|
| Meeting paper hub | One controlled version of each board paper. Pulled in, checked by the CoS office, approved by the leader. A seven-day view flags meetings still missing a paper. | [Demo](demos/meeting-paper-hub.html) | Single HTML file |
| Executive daily briefing | Pulls calendar, market data, KPIs, FCA, Bank of England and competitor news into one morning page. Prototyped in n8n, now runs on a free Cloudflare Worker. | [Demo](demos/executive-briefing.html) | [Worker](workers/executive-briefing.worker.js), [n8n](n8n/executive-daily-briefing.json) |
| AI risk and control register | Eight AI use cases, a four-step assessment, rule-based scoring on seven factors, 23 tiered controls, approval route, audit log and export. | [Demo](demos/ai-risk-register.html) | Single HTML file |
| Self-publishing research pipeline | A Claude agent searches live sources each Monday, writes a 450-word piece, drops any source it did not actually retrieve, and publishes it. | [Demo](demos/self-publishing-pipeline.html) | [Worker](workers/ops-leadership-weekly.worker.js) |

## Why these exist

Most of a Chief of Staff's week goes on collecting, chasing and reformatting. These tools take that work off the desk and make the output the same every time, which matters more to a leader than raw speed. The versions I built at work did things like cut 50 hours a month of manual KPI reporting and move multi-layer paper approvals onto one platform.

## How I built this

I use Claude as my main build tool, the same way I would brief a developer. My part is the operator work: picking the problem, writing the rules, deciding what the tool must never do, testing it and choosing where it runs. Claude writes most of the code from that brief.

A few of the calls I made:

- **The research agent cannot make things up.** It may only use figures from the sources it found, it has to name the source in the same sentence, and the code drops any link it did not actually retrieve before publishing.
- **Risk scoring is rules, not AI.** The risk register scores with fixed rules and override policies, so the same answers always give the same tier. That makes it auditable, which a risk committee needs.
- **Cheap to run.** I prototyped the briefing in n8n. When the trial ended I moved it to a free Cloudflare Worker rather than pay for a tool, and it does the same job.
- **Fictional data only.** Every demo uses a made-up bank and made-up meetings, so nothing from a real employer goes into it.

## Stack

- **Claude** (Anthropic API with web search) for research and drafting
- **n8n** for prototyping workflows, then **Cloudflare Workers** to run them free with no servers
- **Plain HTML, CSS and JavaScript** for the demos, so each one is a single file that embeds anywhere (Framer, GitHub Pages, Notion)

## Running the Workers yourself

Each Worker file has setup steps at the top. In short: create a Worker in the Cloudflare dashboard, paste the file, add the secrets it names (for example `ANTHROPIC_API_KEY`), and deploy. No keys are stored in this repo.

## About me

Chief of Staff with 10+ years in operations, board governance and strategic projects for senior leaders. I have governed an £80m budget, led reviews that saved £7m a year, and ran a £0.9m bank-wide Copilot rollout. I started out in journalism and still care most about clear writing.

[Portfolio](https://khazma.framer.ai)

---
All demo data is fictional. No client, employer or customer data is included.

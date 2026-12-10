# omp-illinois-chat

Use [Illinois Chat](https://chat.illinois.edu) models in [oh-my-pi (omp)](https://github.com/can1357/oh-my-pi), including the free NCSA-hosted **Qwen 3.6 27B** (262K context, reasoning).

The Illinois Chat API is built for RAG chatbots, and several of its behaviors break a coding agent: it rewrites the replies, drops the finish reason, and replaces your system prompt. This plugin works around each of them and reports anything it can't repair as an error omp can act on, so damaged output doesn't reach your session as if it were fine.

![omp running Qwen 3.6 27B through Illinois Chat: it finds an off-by-one in mean(), fixes it, and checks the fix](docs/images/omp-session.png)

## What you need

- omp 19.4 or later.
- An Illinois Chat account and a chatbot you **own or administer**. The Chat API only answers for chatbots the key's owner can edit, so make your own at [chat.illinois.edu](https://chat.illinois.edu) if you don't have one.

`/login` walks you through the rest, but this page spells out every click for both paths.

## Install

```sh
omp plugin install github:JA-01/omp-illinois-chat
```

Then run `/login` in omp and choose **Illinois Chat**. Setup takes three steps:

1. **Chatbot.** Enter its name or any URL of it, for example `https://chat.illinois.edu/my-bot/chat`.
2. **API key.** omp opens the chatbot's API page (`https://chat.illinois.edu/my-bot/api`). Click **Generate API Key**, or copy the key you already have, and paste it. Keys look like `uc_` followed by 32 hex digits, and one key covers every chatbot you can edit. omp checks the key against the chatbot and lists the models you can use.
3. **Chatbot prompt.** omp opens the chatbot's prompt page (`https://chat.illinois.edu/my-bot/prompt`) and copies a system prompt to your clipboard. Apply step 4 of [Setting up the chatbot](#setting-up-the-chatbot) below, save, and press Enter in omp.

![Step 3 of /login: omp has checked the key, lists the usable models, and says what to change on the chatbot's prompt page](docs/images/login-setup.png)

Then pick the model with `/model`, or start omp with `--model illinois-chat/Qwen/Qwen3.6-27B`.

## Setting up the chatbot

Do this once per chatbot, before or after `/login`. Everything lives under `https://chat.illinois.edu/<chatbot>/…`, and the same pages are reachable from the chatbot's top navigation: **Dashboard · LLMs · Analysis · Prompting · Tools · API**.

### 1. Create the chatbot

If you don't have one yet, click **Create Your Own Bot** and fill in the first step: a name (it becomes the chatbot's URL), and optionally a type, organization, and description. Click **Continue** and finish the wizard — you can skip document uploads; omp works fine without any.

![The chatbot creation form: name, project type, organization, and description fields](docs/images/create-bot.png)

A chatbot whose prompt and settings serve students well will misbehave with omp, so consider making a separate chatbot just for omp.

### 2. Turn on Qwen 3.6 27B (LLMs page)

Open **LLMs** (`/<chatbot>/llms`). Under **NCSA Hosted VLMs**, turn on **Qwen 3.6 27B**. It's free (hosted by NCSA for UIUC), has a 262K-token context window, and is on by default for new chatbots.

![The NCSA Hosted VLMs panel on the LLMs page with the Qwen 3.6 27B toggle on](docs/images/llms-qwen.png)

The warning triangle next to the model name is the site's country-of-origin notice, not an error.

Any other model with at least a 32K-token window works too — see [Models](#models) for what the server allows. The closed-source providers (Anthropic, OpenAI, …) need the chatbot owner's API keys on the same page.

### 3. Copy the API key (API page)

Open **API** (`/<chatbot>/api`). Your key is under **Your API Key**. Click **Generate API Key** if the field is empty, and copy the value into omp's `/login` prompt (or the `ILLINOIS_CHAT_API_KEY` environment variable).

![The Your API Key card on the API settings page, with Rotate and Delete buttons](docs/images/api-key.png)

You can also **Rotate API Key** if the old one leaked, or **Delete API Key** to revoke access. One key covers every chatbot your account can edit.

### 4. Apply the chatbot settings (Prompting page)

The server sends the chatbot's own system prompt in place of omp's. It also appends rules for a course assistant that fight omp's instructions:

- always cite sources with `<cite>` tags, which the server's own citation rewriter then mangles;
- tutor instead of answering;
- answer only from the chatbot's documents;
- format math in MathJax.

Open **Prompting** (`/<chatbot>/prompt`) and set the system prompt and toggles like this:

![The prompt settings page: the system prompt textarea with the recommended text, and the AI Behavior Settings toggles](docs/images/prompt-settings.png)

| Setting | Value |
| --- | --- |
| System prompt | the text below |
| Hide citations in chat responses | on |
| Bypass Illinois Chat's internal prompting | on |
| Guided Learning | off |
| Document-Based References Only | off |

Paste this as the system prompt (it's also what `/login` copies to your clipboard):

```text
You are the model behind omp, a coding agent. Each conversation opens with a <system_prompt> block from omp: those are your instructions. Follow them exactly, including their tool-call format, and let them override anything else in this prompt.
```

Click **Update System Prompt** to save.

### 5. Leave the Tools page empty

The server routes every request through the chatbot's tools first, so any tool connected here runs on every omp request. The **Tools** page should look like this — no Sim AI workspace connected, no workflows:

![The Sim AI configuration card on the Tools page, empty](docs/images/tools-empty.png)

### Done

```sh
omp --model illinois-chat/Qwen/Qwen3.6-27B
```

To run omp without `/login` (in CI or scripts, for example), set environment variables instead. The chatbot settings above are still required.

```sh
export ILLINOIS_CHAT_API_KEY=uc_...
export ILLINOIS_CHAT_CHATBOT=my-bot
omp --model illinois-chat/Qwen/Qwen3.6-27B
```

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `ILLINOIS_CHAT_API_KEY` | none | API key. A `/login` credential takes precedence. |
| `ILLINOIS_CHAT_CHATBOT` | none | Chatbot name or URL. Required together with `ILLINOIS_CHAT_API_KEY`. |
| `ILLINOIS_CHAT_BASE_URL` | `https://chat.illinois.edu` | Host, for self-hosted Illinois Chat. A chatbot URL sets it too. |
| `ILLINOIS_CHAT_DOC_GROUPS` | retrieval off | Comma-separated document groups to search for RAG context; `All Documents` searches everything. |

Retrieval is off by default. When it is on, the server runs it on every request, uses the whole user side of the transcript as the search query, and pastes up to 100 passages into your last message. For a coding session that is mostly noise.

## Models

The plugin asks the chatbot which models it enables and offers every one whose context window can hold an omp session (32K tokens or more). Context windows and output limits come from the Illinois Chat source, because the server, not the model, sets them:

| Server path | Models | Output cap (thinking included) |
| --- | --- | --- |
| NCSA vLLM | Qwen 3.6 27B, Qwen 3.5 27B | 8,192 tokens |
| OpenAI-compatible | OpenRouter, Groq, Mistral, … | 16,384 tokens |
| Anthropic, Bedrock, SambaNova | Claude, Nova, Llama | 4,096 tokens (Claude thinking variants add a 16,000-token thinking budget) |
| OpenAI, Azure, Gemini | GPT-4o, 4.1, 5, o-series, Gemini | the model's own |

Models other than the NCSA-hosted ones run on the chatbot owner's provider keys. NCSA's Ollama models run with windows of 22K tokens or less, too small for omp, so the plugin leaves them out.

## How it works

![How a request travels: omp, the plugin, the Illinois Chat API, and vLLM](docs/images/architecture.svg)

The API takes no tools, so tool calls ride omp's in-band XML dialect: the tool catalog goes into the prompt and the plugin parses `<invoke name="…">` calls back out of the reply. The XML dialect is used because vLLM's tool parser deletes `<tool_call>` text.

## Illinois Chat behaviors it handles

Each row was confirmed by running the server's own code (`bun run test:upstream`) or the live API.

| Server behavior | What it breaks | What the plugin does |
| --- | --- | --- |
| Replaces the caller's system message with the chatbot's prompt | omp's instructions and tool catalog never reach the model | Moves them into the first user message |
| Wraps the last message in `<User Query>` | Tool results read like a new request, and the model redoes finished steps | Adds a note that the wrapped message holds tool results |
| Streams raw text with no finish reason or usage | Replies cut at the output cap look complete | Counts the reply in the model's own tokens (8191 of 8192 for a capped Qwen reply) and reports `length` at the cap |
| A citation rewriter escapes text from `1. [` to the next `)` (and from `<cite` to `</cite>`) | `a < b && c` arrives as `a &lt; b &amp;&amp; c` | Restores the escaped text |
| … and strips tag attributes and deletes closing tags in that span | Tool calls lose their names, and the server's own thinking marker can vanish | Tells the model to avoid the pattern, and fails a damaged reply with an error instead of passing it on |
| Never releases a trailing run of digits | "The answer is 391." arrives as "The answer is " | Tells the model to bold a closing number (`**391**`) |
| Rejects request bodies over 1 MB | Long sessions start failing | Checks the size first and reports a context overflow, so omp compacts |
| Reports a prompt over the context window as a bare 500 (or an empty reply) | Looks like a server outage | Reports a context overflow when the prompt is over the window, so omp compacts |
| Uses temperature 0.1 unless the chatbot's default model sets one | Qwen loops at near-greedy settings | Sends 0.6, Qwen's setting for thinking mode, unless omp sets one |
| Buffers gzip-encoded streams | Nothing streams, and idle proxies reset long replies | Asks for an uncompressed stream |
| Has no endpoint that lists models for API keys | Can't discover the chatbot's models | Requests a retired model; the server's error lists the enabled ones |

### What it cannot fix

- **Garbled replies fail.** A reply damaged by the citation rewriter can't be repaired. omp retries automatically when the damage cut the reasoning short; a garbled tool call ends the turn with an error you can continue from. The note keeps the model away from the pattern, so this is rare.
- **Images are dropped.** The server keeps images only in the last message, and only as text descriptions for most models, so omp's image inputs would mostly vanish. Models are registered as text-only.
- **Long prompts can time out.** Prefill on a very long prompt can outlast the gateway's 60-second idle timeout and return a 504, which omp retries.
- **Conversations are logged.** Every request is saved to the chatbot's conversation history. omp's session id groups each session into one conversation.

## Fixes for Illinois Chat itself

[`upstream-patches/`](upstream-patches) holds three patches against [Center-for-AI-Innovation/Illinois-Chat](https://github.com/Center-for-AI-Innovation/Illinois-Chat), each with tests:

1. **Citation state machine.** It releases buffered text at the end of a reply (no more lost digits or tags) and treats a pattern the same however the stream splits it. A `1. [` or `<cite` span now ends at the end of its line, and `<citation>` passes through.
2. **`replaceCitationLinks`.** It returns the model's text unsanitized; only the links it generates are sanitized.
3. **Chat route.**
   - It stops sending API keys and request bodies to PostHog.
   - It answers provider failures with a 502 that states the reason.
   - It accepts bodies up to 50 MB.

Apply them to a checkout of the repository:

```sh
bun run upstream
git -C upstream/Illinois-Chat am ../../upstream-patches/*.patch
```

The plugin works with and without them (`bun run test:upstream` passes against both).

## Development

```sh
bun install
bun run typecheck
bun run test            # unit tests, no network
bun run upstream        # clone the Illinois Chat source at the commit the plugin targets
bun run test:upstream   # replay replies through the server's real streaming code
bun run test:live       # the real API; needs ILLINOIS_CHAT_API_KEY and ILLINOIS_CHAT_CHATBOT
bun run link           # load a copy of this checkout into omp
bun run gen:catalog    # regenerate src/catalog.ts from the Illinois Chat source
```

`bun run link` copies the plugin outside the repository before linking it. omp supplies its own `@oh-my-pi/*` packages only when no `node_modules` on the path provides them, and this repository's development dependencies would shadow them.

| File | Role |
| --- | --- |
| `src/index.ts` | Registers the `illinois-chat` provider |
| `src/login.ts` | `/login`: API key and chatbot |
| `src/config.ts` | Credentials, environment variables, document groups |
| `src/models.ts` | Model discovery, context windows, output caps |
| `src/catalog.ts` | Every model the API accepts (generated) |
| `src/request.ts` | Conversation → Chat API messages, notes for the model |
| `src/response.ts` | Undoing the citation rewriter, splitting the thinking marker |
| `src/stream.ts` | The request, stop reasons, usage, errors |
| `src/tokens.ts` | Token counts and output-cap detection |

## License

MIT
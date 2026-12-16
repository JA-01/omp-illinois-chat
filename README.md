# omp-illinois-chat

An [oh-my-pi (omp)](https://github.com/can1357/oh-my-pi) plugin for using [Illinois Chat](https://chat.illinois.edu) models as coding agents. The main reason to use it is Qwen 3.6 27B, which NCSA hosts for free for UIUC. It has a 262K-token context window and does reasoning, and though it's not particularly intelligent, it's good enough for small tasks.

This is basically free unlimited Qwen 3.6 27B, so you can run a lot of subagents. However, note that all chats are logged by Illinois Chat, so that's a very big disadvantage.

![omp running Qwen 3.6 27B through Illinois Chat: it finds an off-by-one in mean(), fixes it, and checks the fix](docs/images/omp-session.png)

Illinois Chat wasn't built for this. Its API exists for course chatbots, so it swaps out your system prompt, rewrites the model's replies to add citation links, and never says why a reply stopped. Most of the code here undoes that or works around it. When a reply is too damaged to fix, the plugin turns it into an error so omp can retry instead of acting on garbage.

## Getting started

You need omp 19.4 or newer and an Illinois Chat chatbot that you own or administer. The API only answers for chatbots your account can edit, so if all you have is access to a course's bot, make your own first ([step 1](#1-create-a-chatbot) below).

```sh
omp plugin install github:JA-01/omp-illinois-chat
```

Then run `/login` in omp and pick **Illinois Chat**. It asks for three things:

1. The chatbot: its name, or any URL from it, like `https://chat.illinois.edu/my-bot/chat`.
2. An API key. omp opens the chatbot's API page, where you click **Generate API Key** (or copy the key you already have) and paste it in. omp checks the key right away and shows which models you can use.
3. The prompt settings. omp opens the chatbot's Prompting page and copies the system prompt it needs to your clipboard. Set things up as described in [step 4](#4-change-the-prompt-settings), save, and press Enter.

![Step 3 of /login: omp has checked the key, lists the usable models, and says what to change on the chatbot's prompt page](docs/images/login-setup.png)

After that, pick the model with `/model`, or start omp with it:

```sh
omp --model illinois-chat/Qwen/Qwen3.6-27B
```

## Setting up the chatbot

You only do this once per chatbot, before or after `/login`. Every page lives under `https://chat.illinois.edu/<chatbot>/` and is linked from the chatbot's top bar.

### 1. Create a chatbot

Click **Create Your Own Bot**, give it a name (the name becomes its URL), and click through the rest of the wizard. You don't need to upload any documents.

![The chatbot creation form: name, project type, organization, and description fields](docs/images/create-bot.png)

If you already run a chatbot for students, make a separate one for omp. The settings below would make it a bad course assistant, and a course assistant's settings make it a bad coding agent.

### 2. Turn on Qwen 3.6 27B

On the **LLMs** page, under **NCSA Hosted VLMs**, check that **Qwen 3.6 27B** is on. It's on by default for new chatbots. The warning triangle next to it is the site's country-of-origin notice, not an error.

![The NCSA Hosted VLMs panel on the LLMs page with the Qwen 3.6 27B toggle on](docs/images/llms-qwen.png)

Other models work too, as long as their context window is at least 32K tokens (see [Models](#models)). At the moment, all models other than Qwen 3.6 27B have their context window set to 8k tokens on the Ollama server they're running on, so they can't be used. The paid ones, like Anthropic and OpenAI, need the chatbot owner's API keys on this same page.

### 3. Get an API key

Your key is on the **API** page under **Your API Key**. If the field is empty, click **Generate API Key**. Keys start with `uc_`, and one key works for every chatbot you can edit. If a key leaks, rotate or delete it here.

![The Your API Key card on the API settings page, with Rotate and Delete buttons](docs/images/api-key.png)

### 4. Change the prompt settings

This step matters most. Illinois Chat ignores omp's system prompt and uses the chatbot's own instead. By default it also adds rules meant for a course assistant: cite sources in `<cite>` tags, tutor rather than answer, stick to the course documents, and write math in MathJax. All of that fights omp.

On the **Prompting** page, replace the system prompt with this (it's what `/login` copies for you):

```text
You are the model behind omp, a coding agent. Each conversation opens with a <system_prompt> block from omp: those are your instructions. Follow them exactly, including their tool-call format, and let them override anything else in this prompt.
```

Then turn on **Hide citations in chat responses** and **Bypass Illinois Chat's internal prompting**, turn off **Guided Learning** and **Document-Based References Only**, and click **Update System Prompt**.

![The prompt settings page: the system prompt textarea with the recommended text, and the AI Behavior Settings toggles](docs/images/prompt-settings.png)

### 5. Leave the Tools page empty

Every request goes through the chatbot's tools before it reaches the model, so anything connected here would run on every omp request. The page should look like this, with no Sim AI workspace and no workflows:

![The Sim AI configuration card on the Tools page, empty](docs/images/tools-empty.png)

## Using it without /login

In CI or scripts, set environment variables instead of logging in. The chatbot still needs the settings above.

```sh
export ILLINOIS_CHAT_API_KEY=uc_...
export ILLINOIS_CHAT_CHATBOT=my-bot
omp --model illinois-chat/Qwen/Qwen3.6-27B
```

If you've also logged in with `/login`, the login takes precedence over these.

There are two more variables. `ILLINOIS_CHAT_BASE_URL` points the plugin at a self-hosted Illinois Chat; giving it a chatbot URL on another host does the same. `ILLINOIS_CHAT_DOC_GROUPS` turns on retrieval from the chatbot's documents: give it a comma-separated list of document groups, or `All Documents`. Retrieval is off by default. When it's on, the server runs it on every request, searches with the whole transcript, and pastes up to 100 passages into your message, which is mostly noise in a coding session.

## Models

omp offers whichever models your chatbot has turned on, as long as their context window is at least 32K tokens; omp's own instructions take about 10K. The server, not the model, decides how much a model can write in one reply, thinking included:

| Models | Most a reply can be |
| --- | --- |
| Qwen 3.6 27B and Qwen 3.5 27B (NCSA) | 8,192 tokens |
| OpenAI-compatible providers (OpenRouter, Groq, Mistral, …) | 16,384 tokens |
| Claude, Nova and Llama through Anthropic, Bedrock or SambaNova | 4,096 tokens, plus a 16,000-token thinking budget for Claude's thinking models |
| OpenAI, Azure and Gemini | whatever the model allows |

NCSA's Ollama models are left out because their context windows are 22K tokens or less.

## How it works

![How a request travels: omp, the plugin, the Illinois Chat API, and vLLM](docs/images/architecture.svg)

The API has no tool calling, so the plugin puts omp's tool definitions in the prompt and parses tool calls back out of the reply as `<invoke name="…">` XML. It can't use Qwen's usual `<tool_call>` format, because NCSA's vLLM deletes that text from the reply.

Everything else is about working around the server. Each of these was confirmed against the server's own code (`bun run test:upstream`) or the live API.

- The server replaces your system prompt with the chatbot's. The plugin moves omp's instructions into the first message, which is why the chatbot prompt in step 4 tells the model to look there.
- It wraps the latest message in `<User Query>` tags. That made tool results look like a new request, and the model kept redoing steps it had already finished. The plugin adds a note explaining the wrapper.
- Replies come back as plain text, with no finish reason and no token counts. The plugin counts tokens itself in the model's own tokenizer. When a reply used up the whole output budget, it reports the reply as cut off so omp continues instead of treating it as finished.
- A citation rewriter meant for links like `1. [source](…)` mangles anything that looks like one. From `1. [` to the next `)`, and from `<cite` to `</cite>`, it HTML-escapes the text, strips tag attributes and deletes closing tags. The plugin un-escapes what it can and tells the model to avoid the pattern. A reply it can't repair, such as a broken tool call or reasoning that lost its closing tag, becomes an error omp can retry.
- The same rewriter holds back digits at the end of a reply, waiting to see whether a citation follows, and then never sends them. "The answer is 391" arrives as "The answer is ", and a reply that's only a number arrives empty. The plugin reminds the model in every request to bold a number it ends on.
- Requests bigger than 1 MB get rejected, and a prompt too long for the model comes back as a bare 500 or an empty reply. The plugin reports both as a context overflow, so omp compacts the conversation.
- Unless the chatbot's default model sets a temperature, the server uses 0.1, which makes Qwen loop. The plugin sends 0.6, Qwen's recommended setting for thinking mode, unless omp asks for something else.
- Gzipped replies get buffered until they're complete, so nothing streams and long replies hit idle timeouts. The plugin asks for an uncompressed stream.
- There's no endpoint that lists a chatbot's models. The plugin requests a retired model that no chatbot can have turned on and reads the list out of the error message.

## Known problems

- Some replies can't be saved. If the citation rewriter breaks a tool call or eats the end of the model's reasoning, you get an error. omp retries the reasoning case on its own; a broken tool call ends the turn with an error you can continue from. It doesn't happen often, because the model is told to avoid the pattern.
- A number at the very end of a reply can still disappear if the model ignores the reminder, and there's no way to detect it when that happens.
- Images don't work. The server only keeps images from the last message, and for most models it turns them into text descriptions, so the models are registered as text-only.
- A very long prompt can take longer to process than the gateway's 60-second idle timeout and fail with a 504. omp retries it.
- Illinois Chat saves every request in the chatbot's conversation history. Each omp session shows up as one conversation.

## Patches for Illinois Chat

The proper fix belongs on the server, so [`upstream-patches/`](upstream-patches) has three patches for [Illinois Chat](https://github.com/Center-for-AI-Innovation/Illinois-Chat), each with tests:

1. A fix for the citation state machine. It sends any text it was holding back when the reply ends, so trailing digits and tags no longer go missing, and it handles a pattern the same way however the stream happens to split it.
2. A fix for `replaceCitationLinks`, so it stops sanitizing the model's own text and only sanitizes the links it generates.
3. Changes to the chat route. It stops sending API keys and request bodies to PostHog, answers provider failures with a 502 that says what went wrong, and accepts request bodies up to 50 MB.

To apply them to a local checkout:

```sh
bun run upstream
git -C upstream/Illinois-Chat am ../../upstream-patches/*.patch
```

The plugin works with or without them.

## Development

```sh
bun install
bun run typecheck
bun run test            # unit tests, no network
bun run upstream        # clone Illinois Chat at the commit the plugin targets
bun run test:upstream   # run replies through the server's real streaming code
bun run test:live       # hit the real API (needs ILLINOIS_CHAT_API_KEY and ILLINOIS_CHAT_CHATBOT)
bun run link            # load a copy of this checkout into omp
bun run gen:catalog     # regenerate src/catalog.ts from the Illinois Chat source
```

`bun run link` copies the plugin out of the repo before linking it. omp only provides its own `@oh-my-pi/*` packages when no `node_modules` above the plugin already has them, and this repo's dev dependencies would get picked up instead.

To find your way around the code, start at `src/index.ts`, which registers the provider. `src/request.ts` turns the omp conversation into the API's messages. `src/stream.ts` sends the request and decides stop reasons and errors, with help from `src/response.ts` (undoing the rewriter, splitting out the reasoning) and `src/tokens.ts`. `src/login.ts` is the `/login` flow, `src/config.ts` handles credentials and environment variables, and `src/models.ts` handles model discovery, with `src/catalog.ts` generated from the Illinois Chat source.

## License

MIT

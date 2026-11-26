# cache-clock

A Claude Code mod that shows, in a row above the prompt, how long the main conversation's prompt cache has left before it expires:

```
cache ● warm, ~52m left (1h) · 184k tok · spent ~$0.41 · reload ~$1.47 (est.)
```

- **Cache state and timer**, coloured red/amber/green: green with more than 20 minutes left, yellow from 20 minutes, red from 5 minutes and once expired. The lifetime (5m or 1h) comes from what each request actually wrote to the cache; a cache read renews it.
- **Tokens** held in the cache, **spent**: estimated cost of the conversation's cache reads and writes this session, and **reload**: estimated cost of writing the cache again once it has expired.
- **A notification** two minutes before the cache expires (a toast in the app if system notifications are off).
- Updates every 2 minutes, after each model request, and exactly at the 20- and 5-minute colour changes.

Subagents keep caches of their own and are not counted.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install cache-clock --marketplace uc-one/claude-cache-counter-mod
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```
claude plugin install cache-clock --marketplace uc-one/claude-cache-counter-mod
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `uc-one/claude-cache-counter-mod`, then **Add plugin**.

## Costs are estimates

Prices are a built-in table of Anthropic first-party API list prices (November 2026): cache writes at 1.25x the model's input price for 5 minutes and 2x for 1 hour, cache reads at each model's own rate. They do not account for fast mode, long-prompt pricing, Bedrock/Vertex pricing or subscription plans, and are not your bill. Models missing from the table show tokens without costs.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

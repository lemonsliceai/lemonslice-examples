LiveKit **Agents** worker (Python): [`uv`](https://docs.astral.sh/uv/) + `pyproject.toml`.

Loads environment from `.env` / `.env.local` in the example folder (`11-speech-to-speech/`), the same files Next.js reads.

From `11-speech-to-speech/`: `npm run dev:agent` or `npm run dev:all`.

Equivalent commands from `agent/`:

```bash
uv sync
uv run python src/agent.py dev
```

Production-style:

```bash
uv run python src/agent.py start
```

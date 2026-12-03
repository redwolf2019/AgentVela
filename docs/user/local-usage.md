# Local agent usage

Open **Usage** beside **Issues** in the desktop sidebar, or select **Usage** in mobile navigation. The page adds the token usage reported by each selected AgentVela environment. With a Mac and three connected Linux environments selected, the total includes all four machines.

Choose **Today**, **7 days** (the default), or **30 days**. Each range includes today in each host's local time zone. The trend shows usage by date. Open **Daily report** for exact token counts and estimated costs, or expand an agent to see its models and environments. Two machines with copies of the same history each contribute their own usage to the total.

Each selected server needs terminal operation permission and a working `npx`. Opening the page or choosing **Refresh** runs ccusage against the history available to the server's OS user, including sessions started outside AgentVela. To check one machine, select only that environment and run this command there with the same user and time zone:

```sh
npx --yes ccusage@latest --last 30 --json --by-agent
```

Antigravity sessions started in AgentVela are stored in `~/.agentvela/userdata/providers/antigravity` (or `providers/antigravity` under your custom state directory), and the page includes them. To include them in the command above, set `ANTIGRAVITY_DATA_DIR` to that directory plus the Antigravity directories you use, such as `~/.gemini/antigravity-cli`, separated by commas. Setting the variable replaces ccusage's default Antigravity locations.

The page uses each day's `totalTokens` and the USD estimate supplied by ccusage. A model breakdown includes only tokens assigned to a category. An agent’s reported total can also include unclassified tokens. When ccusage omits prices, its tokens still count. Switching date ranges reuses the same report.

The environment count shows how many selected machines have returned a fresh report. An offline machine, a failed command, or a missing permission leaves the other machines' totals visible. A dated preview can appear while fresh reports load. Use **Refresh** after restoring the connection or fixing the command.

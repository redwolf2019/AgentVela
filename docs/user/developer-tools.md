# Developer tools on Desktop

Open **Tools** in the chat header to work with text alongside a thread. The button also appears in projects without Git and in scratch threads. Inputs stay in the Desktop window, including when the thread uses a remote server. Close and reopen the panel to resume editing. Closing the window clears its drafts.

| Tool               | What it does                                                                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base64             | Encode UTF-8 text or decode Base64 back to text.                                                                                                                        |
| JSON               | Format a document with two-space indentation. A syntax error shows its line and column. Formatting preserves large integers and duplicate keys.                         |
| URL parameters     | Encode or decode a single parameter value, including spaces, Unicode, and embedded URLs.                                                                                |
| Unix timestamp     | Convert seconds or milliseconds to local time and UTC. To convert back, enter local time as YYYY/MM/DD HH:mm:ss or fill in the six date and time fields.                |
| UUID v7            | Generate a time-ordered identifier.                                                                                                                                     |
| Cron expression    | Enter five fields, from minute through weekday, to preview the next five runs. Select UTC to interpret the expression in UTC. The default is your computer’s time zone. |
| Text diff          | Paste the original and revised texts, then select **Compare** to see added and removed lines. Indentation counts as a change.                                           |
| Password generator | Generate 8–128 characters using the selected groups. The default is 24 characters with uppercase letters, lowercase letters, digits, and symbols.                       |

The Unix clock updates every second. **Stop** freezes the display, **Refresh** reads the current time once, and **Start** resumes updates. Each converter keeps its own input and unit.

**Copy** writes the current result to the system clipboard. Switching tools or closing the panel clears the generated password from the panel. A password you copied remains on the system clipboard until its contents change.

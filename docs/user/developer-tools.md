# Developer tools on Desktop

Open **Tools** in the chat header to work with text alongside a thread. The button also appears in projects without Git and in scratch threads. Inputs stay in the Desktop window, including when the thread uses a remote server. Close and reopen the panel to resume editing. Closing the window clears its drafts.

| Tool               | What it does                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base64             | Encode UTF-8 text or decode Base64 back to text.                                                                                                         |
| JSON               | Format a document with two-space indentation. A syntax error shows its line and column. Formatting preserves large integers and duplicate keys.          |
| URL parameters     | Encode or decode a single parameter value, including spaces, Unicode, and embedded URLs.                                                                 |
| Unix timestamp     | Convert seconds or milliseconds to local time and UTC. To convert back, enter local time as YYYY/MM/DD HH:mm:ss or fill in the six date and time fields. |
| UUID v7            | Generate 1–1,000 time-ordered identifiers at once. Copy the batch with one UUID per line.                                                                |
| Cron expression    | Build a schedule by field or paste an expression and select **Parse expression**. The preview lists the next five runs in your chosen time zone.         |
| Text diff          | Open the comparison dialog, paste both texts and select **Compare**. Wide windows show changes side by side. Indentation counts as a change.             |
| Password generator | Generate 8–128 characters using the selected groups. The default is 24 characters with uppercase letters, lowercase letters, digits, and symbols.        |

The Unix clock updates every second. **Stop** freezes the display, **Refresh** reads the current time once, and **Start** resumes updates. Each converter keeps its own input and unit.

The Cron editor opens with a schedule that runs every second in your local time zone. Select a field to set a range, a step, or individual values. Drag across values to select several at once. **Common schedules** includes presets such as every five minutes and daily at midnight.

Five-field expressions keep crontab rules, including Sunday as 0 or 7. With six or seven fields, use `second minute hour day month weekday [year]`, number weekdays from Sunday (1) to Saturday (7), and put `?` in either day or weekday. For example, `0 0 9 ? * MON-FRI` runs at 09:00 on weekdays. Explicit years range from 1970 through 2099. A schedule that ends sooner shows only its remaining runs.

**Copy** writes the current result to the system clipboard. Switching tools or closing the panel clears the generated password from the panel. A password you copied remains on the system clipboard until its contents change.

# Reader pilot

**Status** · Prepared for an independent developer. No human performance result has been recorded.

## Facilitator setup

Prepare three small, fictional changes in a disposable project. Have a second developer verify the expected behavior and tests. Record the base and head locally. Keep the answer key away from the participant.

| Case | Example change | What to check when scoring |
| --- | --- | --- |
| A | Add a keyboard shortcut to archive a book | Both entry paths, shared permission check, denied access and a keyboard test |
| B | Add a retry button for a failed image upload | Failure handling, cancellation, retry and preservation of the chosen image |
| C | Add a format filter to a library search | Resetting pagination, result ordering and a test for empty results |

Use the same code, comparison endpoints and machine for each tool. Prepare temporary isolated evaluation copies for historical states. Never switch branches or write models in the original project. For legacy Atlas, use the existing export if current, or prepare the explicit export in the disposable copy before the session. For Atlas Local, open the target without metadata. Disable AI for the timed trials. Warm each tool once, record the startup time separately and close all source tabs.

Randomize the cases. Alternate which tool goes first, reversing that order for the next participant. If one participant sees the same case twice, flag the second attempt as practiced. Allow ten minutes per question. Start each trial on the home screen and read the prompts verbatim. Give no paths, symbol names or search hints.

## Questions to read aloud

| Case | Behavior question | Review question |
| --- | --- | --- |
| A | How do the menu and shortcut archive a book? | What could let the shortcut bypass a permission check? |
| B | How does the reader retry an upload? | Which change could discard the selected image or repeat a cancelled upload? |
| C | What happens when a reader filters library results by format? | When could valid search results appear empty? |

Ask the reader to show the controlling rule, one relevant test and something the code cannot guarantee. Stop the clock when all three are correct. A missing test run is not a failure. Claiming an unrecorded pass is a false alarm. Record the first unsupported inference and whether the reader corrected it.

## Score sheet

Copy one row per reader, tool, case and question. Use anonymized participant IDs and keep the sheet local.

| Reader | Tool | Case | Question | First or practiced | Seconds | Unique files opened | Missed effects | False alarms | Rule, test, uncertainty correct |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| | | | | | | | | | |

Compare paired times and file counts on correct trials. Report timeouts, missing effects and false alarms separately. Preserve the denominator and distinguish first attempts from practiced attempts. Collect one suggestion for confusing navigation and one for unclear evidence before ending the session.

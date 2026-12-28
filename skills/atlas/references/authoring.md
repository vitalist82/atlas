# Write a guide from current code

For an explicitly trusted live workspace, include `--trusted-project` in every command below, including `publish`. Check that the guide brief reports `dependencyMode` as `installed`. Cite application evidence for behavior. Package declarations supply type information only.

Run commands as `node "<atlas>" COMMAND --root "<root>" --json`. Use the `guide` brief's workspace, snapshot and guideVersion verbatim. It contains current areas, example actions and entry points. Page through the areas with `guide --offset N --snapshot ID`. Use the same snapshot with other queries. Never use an existing Atlas export or this skill's examples as evidence.

## Investigate

- Use `search --query TEXT --kind action` or `search --kind file` to locate visible labels, routes, services and files. Narrow results with `--limit` and `--offset`.
- Use `inspect --id ID` to examine area members or symbol relationships. For typical journeys, start with `trace --id ACTION_ID --limit 4`. Page with `--offset` or narrow with `--branch Guards`, `Operations`, `Rejection` or `Recovery`. Each result path is distinct. The list of reachable steps does not establish order.
- Read `evidence --id ID` for supporting code. Cite the IDs of actual source spans, symbols, actions or files you checked. Prefer precise sites and symbols. Use the ID of an admitted file for languages without symbol support. Area IDs identify groups and are invalid as citations.
- For an unfamiliar app, explain its purpose and who uses it, group related features into human-readable sections, and describe meaningful external services if the code supports them. Cover the main product areas, then provide representative journeys from trigger to outcome, including relevant conditions and recovery. Trace only enough code for each claim. State uncertainty about inferred callbacks or unseen behavior. Don't invent people, services, steps, test runs or runtime order. For a library use real API usage or a reading path. If nothing is readable, report the gap and leave the live map available.

## Structure and diagrams

The first citation for the whole application determines **Start here**. For each section put the best entry file or symbol inside that section first. In walkthroughs cite the file or symbol that implements each step first. Atlas uses those citations to connect the original Structure and Workflows views to current files. Choose short, specific names and plain-language summaries. Keep related areas together, even across folders. Mention an external service only when evidence shows the interaction.

## Publish

Send one UTF-8 JSON object on standard input to `node "<atlas>" publish --root "<root>" --json`. In PowerShell, use a single-quoted here-string piped to Node with UTF-8 output encoding. In a POSIX shell, use a quoted heredoc. Keep credentials, raw code, prompts and local absolute paths out of the text. Do not write a draft into the project.

This example illustrates the shape. Replace every value with current findings. Each guide is a complete replacement for this workspace and snapshot. Preserve the user's requested focus.

```json
{
  "workspace": "workspace from guide",
  "snapshot": "snapshot from guide",
  "guideVersion": "guideVersion from guide",
  "name": "Room bookings",
  "summary": "Staff reserve meeting rooms for scheduled visits.",
  "evidence": ["entry-id"],
  "actors": [{"name": "Staff", "summary": "Choose a room and time.", "evidence": ["control-id"]}],
  "services": [{"name": "Reservations API", "summary": "Receives reservation requests.", "evidence": ["operation-id"]}],
  "sections": [
    {"name": "Reservations", "summary": "Find a room and submit a request.", "areas": ["area-id"], "evidence": ["control-id"]}
  ],
  "walkthroughs": [
    {"name": "Reserve a room", "summary": "Follow a reservation from selection to submission.", "steps": [
      {"name": "Choose a time", "summary": "An occupied slot disables the reserve button.", "evidence": ["control-id"]},
      {"name": "Submit", "summary": "The handler sends the room and time to the reservation service.", "evidence": ["operation-id"]}
    ]}
  ],
  "unknowns": ["How does the server handle simultaneous requests?"]
}
```

- Use 1–40 sections. Each has 1–200 real area IDs, unique across the guide, and at least one citation inside the section. Unassigned areas remain accessible in the diagram. Atlas renders the actors, app, services, sections and real dependency arrows automatically.
- The guide, each section, actor, service and step require a name (100 characters), summary (500 characters) and 1–8 evidence IDs. These lengths are maxima. Walkthrough summaries draw on the cited steps. Use 2–24 steps per walkthrough. Omit unsupported optional lists. Limits are 12 actors, 16 services, 30 walkthroughs, 20 open questions of up to 300 characters and 128 KiB overall.
- Check the returned counts, then run `guide` again and verify the same snapshot, returned guideVersion and `current` state. The open reader refreshes automatically. A citation confirms a real source range, not the truth of an interpretation.
- Fix invalid IDs or schema errors with fresh evidence. If source changed, reread the brief and recheck affected claims before one retry. If another guide won a race, preserve it and report the conflict. Never replace the version token blindly.

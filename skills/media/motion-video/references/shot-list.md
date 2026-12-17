# Planning cuts and sound

Write a shot list before writing any JSX. For each row, record the start and end, the one thing a viewer should notice, exact words, asset and claim IDs, the reason for the next cut, what crosses it and the time to read after movement settles. Put the times in `script.json` as shot durations. Keep the reason in a `cut` note on the outgoing shot so approval covers the edit.

## A 13-second example

Use these beats only if the real product and approved assets support them. This is a timing sketch. A product script still needs three product shots, sources for claims and the owner's sign-off.

| Seconds | Picture and scale | Reason to cut |
| --- | --- | --- |
| 0–1 | The real mark springs in close. | A hole in the mark opens onto the first word. |
| 1–3.5 | A short question lifts into place. Hold it for two seconds. | The last word names the task. Follow its direction to the control that does it. |
| 3.5–6 | Close on the real control. A pointer arrives just before the press. | The press causes a change. Keep the control in the same position across the cut. |
| 6–8 | Show the changed state on the same screen. | Let the selected result grow to fill the frame. |
| 8–10.5 | Ease back to see the finished work in context. | A line in the work sweeps up in the brand accent. |
| 10.5–13 | The line reveals the owner's logo. Let the mark land and hold. | End on a complete frame. |

Check the chain by covering each row in turn. If nothing is lost, remove the shot. If the next shot needs an explanation, show the missing action. Keep the opening brand hit brief enough to see the hook by two seconds.

## Direct the eye

- Pick a detail, measure its position as fractions of width and height, and land the next detail there. In a whip pan, keep travel going the same way after the cut. In an iris, start the opening at the point of contact. Use a straight cut on action when the match already reads. Avoid crossfades that leave two labels competing.
- Start the incoming action a few frames before the outgoing one finishes. For a 14-frame transition at 30 fps, put seven frames on each side of the planned cut. Count the overlap once. Continue the incoming animation at frame 14. Resetting to frame zero creates a second entrance.
- Alternate a quick close view with a longer wide view. A slow push-in buys attention for one detail. A zoom-through needs a subject on both sides. Save spring overshoot for a physical landing. A short, damped camera kick can sell the opening slam. Keep it off small text. Use motion blur only through the fastest frames and check that it clears by the landing.
- Read a line twice after it settles. Allow about one second plus 0.3 seconds per word, longer for unfamiliar names or data. Shorten the line if it needs more time. Give the final action room before playback loops. A still frame can be the best way to show proof.
- Skip a library move if it hides a real interaction, changes a claim, crops a face, violates the brand's motion rules or distracts from a quiet moment. Let existing footage carry the motion. If a character recurs, use the same approved reference pack for face, hands, body and distinctive details.

## Declare and verify holds

A shot can reserve its last `holdSeconds` for a deliberate still. A whole-shot hold is valid. For a pause in the middle, end the shot at the pause's end and start the next on the resumed action. For example, a 0.6-second entrance followed by two seconds of reading time takes 2.6 seconds in total.

```json
{
  "id": "end",
  "seconds": 2.6,
  "holdSeconds": 2,
  "visual": "logo: public/brand/logo.svg",
  "claims": []
}
```

Set the composition length to the rounded total seconds times fps. Round cumulative boundaries the same way. On a constant-rate render, a cut at 2 s and 30 fps produces PNGs of frames 59 and 60, numbered from zero in the report. Inspect both, then scrub through the overlap at phone size and watch at normal speed. Check for holes, a repeated entrance, a double cursor, a sudden jump in size or direction, and a flash of old text.

`render` passes the script to `inspect`. For an existing MP4, pass `--script path/to/script.json`. Without it the inspector can only check motion and sampled frames. It has no cut or hold declarations.

- `cuts` links to full-size PNGs in a new directory beside the MP4. A blank side, unchanged pair, missing cut or duration mismatch fails. Put the planned boundary inside the visible change.
- `stillSpans` reports start and exclusive end times in seconds. It compares all neighboring frames at 128 × 128 in RGB. A difference over 12 in any channel on at least 0.05% of pixels counts as motion. Runs of at least 0.75 s and completely frozen shorter clips fail outside declared holds. Holds never excuse blank frames or missing cuts.
- A subtle drift can fall below the threshold and grain can mask a freeze. Read `movementErrors`, check the original frames and correct the edit or plan. Never declare a hold just to clear a failure. Script edits require fresh approval.

## Sound pass

Keep audio off unless the owner supplies it or asks for it. Even then, confirm rights and get explicit approval of the provider, scope and cost before any paid generation or purchase. Record every source and licence in `assets` and name the approved mix in `music`.

Spot the big change first. Score toward it with a distinct drop. Map each visible move to a cue frame, such as a short crackle on the opening impact, a rising sweep into a whip, a click on contact and a restrained pop when the result settles. Leave the reading hold quiet. Avoid a repeating loop unrelated to the edit.

For speech, reduce noise, EQ, de-ess and compress gently. Duck the score under speech, then restore it between lines. Normalize the complete mix to **-14 LUFS integrated**, measure the encoded output and listen for clipping, buried words and cues a frame early or late. Check once muted too.

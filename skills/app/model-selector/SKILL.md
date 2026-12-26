---
name: model-selector
description: Recommend the best AI model for image, video, and audio generation tasks. Triggers on "which model should I use", "recommend a model", "best model for", "what model for", "compare models", "fastest model for", "cheapest model for".
license: MIT
metadata:
  author: genfeedai
  version: "1.0.0"
---

# Model Selector

Recommend a model the user can run in the current workspace. Start with the requested output and identify any constraints that rule out a model, such as a starting image, voice, aspect ratio, duration, resolution or budget.

## Choose a model

1. Read the available models for the requested category from the workspace. Use only active, public entries that the user can select. If the list is unavailable, ask for the available choices before recommending a specific key.
2. Keep models whose input contract supports every requested option. For example, a video made from a starting image needs image-to-video support. Preserve any required sound and duration.
3. For an unspecified model, start with the category default. For a cost-sensitive request, compare quotes for the same inputs and output settings. Include the number of outputs or seconds in the quote. If you cannot obtain a quote, say that the price is unknown.
4. If a saved choice is retired, explain which choice needs replacing. Let the user select the replacement. Never rewrite a saved workflow or substitute a different model during a run.

## Answer

Give the display name and exact model key, the settings that satisfy the request and the quoted credits. Explain the main tradeoff in one sentence. Offer a second choice only if it improves a stated priority. If no model fits, name the limiting requirement and ask which constraint can change.

A recommendation does not authorize a generation.

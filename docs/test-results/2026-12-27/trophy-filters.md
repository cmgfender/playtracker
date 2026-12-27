# Trophy case filters

December 27, 2026 · 1.2.0 · synthetic library with 27 hours in a puzzle game

Turning off Genres left a Genres button and its awards in the total. A previously saved Achievements link could leave an empty list with no selected category when achievements were off. Both browser checks failed against the release.

The shared display filters now cover all three genre award types on the web, TV and widget. The Trophy case selects All if a category disappears, keeps unrelated display choices, and moves keyboard focus to the newly rendered filter after each change.

40 API and display checks and 9 browser checks passed with no skips. The browser tests covered the hidden genre count, old category links, keyboard use, display preferences and local dates. Tests used synthetic data with an in-memory HTTP transport.

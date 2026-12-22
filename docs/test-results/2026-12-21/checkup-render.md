# Checkup after reviewing one missing copy

December 21, 2026 · [Release build](https://github.com/cmgfender/playtracker/actions/runs/50923174336)

The game had three hours from Upstairs and ten from Downstairs. After marking only Downstairs as right, the first read of the remaining row sometimes came back empty. The browser deferred layout of the small correction list under the same rule used for long lists. The stored answer was correct throughout.

In 18 local Chromium runs before the fix the row contained Upstairs in the DOM at replacement time but returned blank rendered text on eight ordinary reads. All 18 kept Upstairs in the API and preserved 780 minutes. Rendering these correction rows immediately eliminated the blank reads in the comparison group and in a separate 18 runs against the changed stylesheet. Long lists elsewhere retain their normal behavior.

The browser test now verifies a single remaining row, immediate layout, the displayed account and its visible review action. It also checks the saved account and playtime separately in both web runtimes.

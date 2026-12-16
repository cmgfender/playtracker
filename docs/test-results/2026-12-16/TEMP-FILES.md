# Temporary test databases · December 16, 2026

The kept-answer fixtures and the title migration test created SQLite files in the system temporary directory and left them there after the assertions finished. A review found the same issue in two history migrations, the API and UI test servers, an older platform migration, and two backup fixtures.

The tests now register cleanup for each directory they create. The title migration uses the system temp location instead of a hardcoded /tmp. The shared API and UI fixtures clean up at the end of their suite. No production source or user library cleanup is included.

## Validation

- On Node 26, all seven edited test files passed syntax checks.
- In a fresh temporary directory, all nine kept-answer and title tests and four selected migration and backup tests passed. The directory was empty after the run.
- In an uncommitted test copy, an intentionally failing assertion immediately after database creation produced the expected failure and left no files behind.
- On the Mac, 210 old kept-answer and 46 old title migration fixture directories were removed after verifying their names, contents, age and synthetic records. Local cleanup was performed separately from the repository changes.
- The iPhone simulator uses its own external build directory. These server fixture changes do not change its source revision.

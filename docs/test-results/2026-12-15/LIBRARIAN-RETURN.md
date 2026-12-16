# Returning from a Librarian correction

[This run](https://github.com/cmgfender/playtracker/actions/runs/49712833218) found three failures.

- Both tests for editing a remembered game waited for Review after an in-place edit on Librarian home. Home opens the editor directly and refreshes the overview. Test each entry separately, including opening the Review URL. Hold the correct request, check the position of Undo while loading and after refresh, then inspect the database after each action.
- The estimate explanation omitted the rule that platform minutes stay fixed. Restore that rule in the time editor. The earlier run already passed the two new browser checks correcting a time without changing the 90-minute total.

The search also reset during a save or reversal. Restore its text on the same view if the session is unchanged and the person has not already started a new search. Keep the title out of saved preferences. Retire the clicked action immediately so it cannot sit beside a replacement during the fade.

The local startup, offline, navigation, release and save run passed 464 checks. Full browser verification is separate. The earlier intermittent Redo timeout alone does not prove a particular cause.

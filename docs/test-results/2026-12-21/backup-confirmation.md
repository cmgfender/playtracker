# Confirming the selected backup

December 21, 2026

The browser test compared the version in a delete request with a second file lookup after changing the backup schedule. A metadata change between opening the list and doing that lookup could cause a mismatch. The warning also implied a replacement even if only metadata had changed.

The test now records the displayed version and deliberately replaces the file under the same name during confirmation. The original confirmation must send the displayed version and receive a conflict. The new file must remain, the list must refresh, and only a fresh confirmation for the new version may delete it. This passed locally. The warning explains that the backup changed and nothing was deleted. The file identity check itself is unchanged.

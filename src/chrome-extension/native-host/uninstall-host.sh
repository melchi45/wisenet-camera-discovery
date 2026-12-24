#!/bin/sh
# Removes what install-host.sh registered for the Wisenet UDP native
# messaging host (current user), for both Chrome and Edge.
# Usage: ./uninstall-host.sh
#
# Deletes only the com.wisenet.ipinstaller.json manifests install-host.sh
# wrote into each browser's NativeMessagingHosts directory. The extension
# itself is removed from chrome://extensions / edge://extensions, and the
# folder this script sits in is yours to delete afterwards. Safe to run
# more than once: anything already gone is reported and skipped.
set -e

HOST_NAME="com.wisenet.ipinstaller"

# Same directory list as install-host.sh; keep the two in step.
case "$(uname -s)" in
  Darwin)
    TARGET_DIRS="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts
$HOME/Library/Application Support/Microsoft Edge/NativeMessagingHosts"
    ;;
  *)
    TARGET_DIRS="$HOME/.config/google-chrome/NativeMessagingHosts
$HOME/.config/microsoft-edge/NativeMessagingHosts"
    ;;
esac

echo "$TARGET_DIRS" | while IFS= read -r TARGET_DIR; do
  [ -z "$TARGET_DIR" ] && continue
  MANIFEST="$TARGET_DIR/$HOST_NAME.json"
  if [ -f "$MANIFEST" ]; then
    rm -f "$MANIFEST"
    echo "Removed:   $MANIFEST"
  else
    echo "Not found: $MANIFEST"
  fi
done

echo "Restart Chrome/Edge (fully quit) so the browser forgets the host."

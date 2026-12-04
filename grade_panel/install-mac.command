#!/bin/bash
# Red Wed Grade: installs the panel for Premiere Pro (this Mac user only)
cd "$(dirname "$0")"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/RedWedGrade"
rm -rf "$DEST" && mkdir -p "$DEST" && cp -R . "$DEST"
for v in 9 10 11 12 13; do defaults write com.adobe.CSXS.$v PlayerDebugMode 1; done
echo
echo "Red Wed Grade is installed. Restart Premiere Pro, then open Window > Extensions > Red Wed Grade."

#!/bin/bash

# Simple version bumper for CharRules
# Usage: ./bump-version.sh [major|minor|patch]

if ! command -v jq &> /dev/null; then
    echo "Error: 'jq' is required but not installed."
    exit 1
fi

TYPE=${1:-patch}
CURRENT_VERSION=$(jq -r '.version' manifest.json)

# Split version
IFS='.' read -r major minor patch <<< "$CURRENT_VERSION"

case $TYPE in
    major)
        major=$((major + 1))
        minor=0
        patch=0
        ;;
    minor)
        minor=$((minor + 1))
        patch=0
        ;;
    patch)
        patch=$((patch + 1))
        ;;
    *)
        echo "Usage: $0 [major|minor|patch]"
        exit 1
        ;;
esac

NEW_VERSION="$major.$minor.$patch"

# Update manifest.json
tmp=$(mktemp)
jq ".version = \"$NEW_VERSION\"" manifest.json > "$tmp" && mv "$tmp" manifest.json

echo "Bumped version from $CURRENT_VERSION to $NEW_VERSION"

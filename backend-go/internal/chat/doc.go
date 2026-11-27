// Package chat is the lobby chat (channel "global") and the in-game chat
// (channel "game:<id>"): sending with permission, mute, normalisation and
// banned-word masking; history; realtime subscription; staff moderation and
// the janitor that removes old messages.
//
// Messages are stored and delivered as plain text. The server never builds
// HTML; clients must render the body as text.
package chat

# The list that draws the Chat View in a suite (ADR 0072): the native list, or the React Native list with
# MUXIFY_E2E_CHAT_ENGINE=react-native. A suite writes `nativeChatList` from $CHAT_ENGINE into the app's Settings.
CHAT_ENGINE=${MUXIFY_E2E_CHAT_ENGINE:-native}
case "$CHAT_ENGINE" in native|react-native) ;; *) echo "MUXIFY_E2E_CHAT_ENGINE is native or react-native"; exit 2 ;; esac
export CHAT_ENGINE

# DeepSeek provider for Android

Add an explicit paid DeepSeek provider for the assistant and opt-in AI translation, using the existing HTTPS Chat Completions client and per-provider encrypted keys. Offer Flash and V4 Pro; DeepSeek supports Auto, Off, Low, High and Max for chat, and Off (default), Low, High and Max for translation. Existing model/provider defaults and other providers' thinking choices remain unchanged.

Acceptance: selecting DeepSeek produces its own endpoint, model and key; translation sends explicit none unless another supported level is chosen; thinking tool-call continuation retains reasoning only during the answer. Switching providers uses a supported effective level without corrupting saved preferences. No live paid calls or release publication. Validate with unit tests and debug build.

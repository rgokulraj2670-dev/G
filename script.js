(() => {
  "use strict";

  window.__jarvisLoaded = true;

  // ==========================================
  // JARVIS 2.0 - COMPLETE SYSTEM
  // Step 1: voice commands
  // Step 2: improved hand gestures
  // Step 3: live world weather + day/night shading on the globe
  // ==========================================

  const $ = (id) => document.getElementById(id);

  // ---------- Earth / 3D ----------
  let earth = null;
  let atmosphere = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let rotating = true;
  let dragging = false;
  let handControlling = false;
  let focusTarget = null;

  // ---------- Weather + day/night ----------
  let weatherPlaces = [];
  let weatherGroup = null;
  let weatherMarkers = [];
  let weatherVisible = true;
  let selectedCity = null;
  let customMarker = null;
  let nightOverlay = null;
  let sunMarker = null;
  let sunUniforms = null;
  let nightVisible = true;
  let sunShiftHours = 0;
  let tapStart = null;

  // ---------- Camera / vision ----------
  let video = null;
  let handCanvas = null;
  let handCtx = null;
  let cameraStream = null;
  let handLandmarker = null;
  let cameraActive = false;
  let detecting = false;
  let lastVideoTime = -1;

  let smoothedHands = [];
  let pinchActive = false;
  let candidateGesture = "";
  let candidateFrames = 0;
  let confirmedGesture = "";
  let lastActionTime = 0;
  let prevPalm = null;
  let prevTwoHandDistance = null;

  // ---------- Voice ----------
  let voiceEnabled = false;
  let commandHandlers = {};
  let recognition = null;
  let wantListening = false;
  let ignoreUntil = 0;

  // ---------- Settings ----------
  const DEFAULT_CAMERA_Z = 3.2;
  const MIN_ZOOM = 1.7;
  const MAX_ZOOM = 5;
  const STABLE_FRAMES = 4;
  const SMOOTHING = 0.55;
  const ACTION_COOLDOWN_MS = 900;

  const WEATHER_REFRESH_MS = 10 * 60 * 1000;

  const TEXTURE_URLS = [
    "https://cdn.jsdelivr.net/gh/mrdoob/three.js@r128/examples/textures/planets/earth_atmos_2048.jpg",
    "https://raw.githubusercontent.com/mrdoob/three.js/r128/examples/textures/planets/earth_atmos_2048.jpg",
    "https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg"
  ];

  const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17]
  ];

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  // ==========================================
  // SETTINGS, NAME AND AI BRAIN
  // ==========================================

  const SETTINGS_KEY = "jarvis.settings.v1";

  const DEFAULTS = {
    name: "JARVIS",
    title: "sir",
    apiKey: "",
    model: "claude-sonnet-5-5",
    proxyUrl: "",
    theme: "obsidian",
    language: "en"
  };

  const settings = Object.assign({}, DEFAULTS);
  const brainHistory = [];
  let brainBusy = false;

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");

      Object.keys(DEFAULTS).forEach((key) => {
        if (typeof saved[key] === "string" && saved[key].trim()) {
          settings[key] = saved[key].trim();
        }
      });
    } catch (error) {
      console.warn("Could not read saved settings:", error);
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      return true;
    } catch (error) {
      console.warn("Could not save settings:", error);
      return false;
    }
  }

  // Swaps the default name and "sir" in any message for the saved ones.
  function personalize(message) {
    return String(message)
      .replace(/\bsir\b/g, () => settings.title)
      .replace(/\bJARVIS\b/g, () => settings.name);
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // Matches the assistant's name (and "jarvis") so it can be dropped from commands.
  function wakeWordRegex(flags) {
    const names = ["jarvis", settings.name.toLowerCase()]
      .filter((name, index, all) => name && all.indexOf(name) === index)
      .map(escapeRegExp);

    return new RegExp("\\b(" + names.join("|") + ")\\b", flags);
  }

  function brandText() {
    const upper = settings.name.toUpperCase();

    return /^[A-Z]{2,12}$/.test(upper)
      ? upper.split("").join(".") + "."
      : upper;
  }

  function applyName() {
    const upper = settings.name.toUpperCase();

    setText("brandName", brandText());
    setText("responseLabel", upper + " RESPONSE");
    setText("footerVersion", upper + " PROTOTYPE VERSION 2.0");
    setText("voiceHeard", "SAY \"" + upper + ", HELP\" FOR COMMANDS");

    document.title = upper + " 2.0";
    refreshSummaries();
  }

  function hasBrain() {
    return !!(settings.apiKey || settings.proxyUrl);
  }

  // The grey line under each Settings section title.
  function refreshSummaries() {
    const theme = THEMES[settings.theme];
    const language = LANGUAGES[settings.language] || LANGUAGES.en;

    let brain = "Not connected";

    if (hasBrain()) {
      brain = activeProvider() === "gemini" ? "Gemini (free) · connected" : "Claude · connected";
    }

    setText("sumTheme", theme ? theme.label : "");
    setText("sumLang", language.label);
    setText("sumAssistant", settings.name + " · " + settings.title);
    setText("sumBrain", brain);
  }

  function updateBrainStatus() {
    refreshSummaries();
    setText(
      "settingsStatus",
      hasBrain()
        ? "AI BRAIN CONNECTED · " + providerLabel() +
          (activeProvider() === "gemini" && !requestedGeminiModel() ? " · AUTO MODEL" : " · " + settings.model.toUpperCase())
        : "AI BRAIN NOT CONNECTED · ADD A KEY TO ENABLE"
    );
  }

  function buildSystemPrompt() {
    const now = new Date().toLocaleString("en-IN", {
      dateStyle: "full",
      timeStyle: "short"
    });

    const context = [sunReport()];

    if (selectedCity && selectedCity.weather) {
      context.push("The user is currently viewing the weather for: " + weatherSummary(selectedCity));
    }

    return "You are " + settings.name + ", a personal AI assistant inside a Stark-style dashboard " +
      "with a 3D Earth showing live city weather and day and night shading, hand-gesture control and voice. " +
      "Address the user as \"" + settings.title + "\". " +
      "Your replies appear on a small screen and are read aloud, so answer in one to three short " +
      "plain sentences with no markdown, lists or emojis. " +
      "When the user asks to change the view, use the dashboard tool. When they ask about the weather anywhere, use the weather tool. " +
      languageInstruction() +
      "Current local time: " + now + ". " + context.join(" ") + " " +
      "The camera is " + (cameraActive ? "on" : "off") + ".";
  }

  const BRAIN_TOOLS = [
    {
      name: "dashboard",
      description: "Control the dashboard: zoom or rotate the Earth, reset the view, show or hide the night shading, or start and stop the camera.",
      input_schema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: [
              "zoom_in",
              "zoom_out",
              "reset_view",
              "pause_rotation",
              "resume_rotation",
              "toggle_night_shading",
              "start_camera",
              "stop_camera"
            ]
          }
        },
        required: ["action"]
      }
    },
    {
      name: "weather",
      description: "Get the live current weather for any city in the world and show that city on the globe.",
      input_schema: {
        type: "object",
        properties: {
          city: { type: "string", description: "City name, for example Tokyo" }
        },
        required: ["city"]
      }
    }
  ];

  function runDashboardAction(input) {
    const action = input && input.action;

    switch (action) {
      case "zoom_in":
        zoomEarth(-0.5);
        return "Zoomed in.";

      case "zoom_out":
        zoomEarth(0.5);
        return "Zoomed out.";

      case "reset_view":
        resetEarth();
        return "View reset.";

      case "pause_rotation":
        rotating = false;
        setText("earth-status", "ROTATION PAUSED");
        return "Rotation paused.";

      case "resume_rotation":
        rotating = true;
        focusTarget = null;
        setText("earth-status", "AUTO ROTATION ACTIVE");
        return "Rotation resumed.";

      case "toggle_night_shading":
        setNight(!nightVisible);
        return nightVisible ? "Night shading is on." : "Night shading is off.";

      case "start_camera":
        startCamera();
        return "Camera is starting.";

      case "stop_camera":
        stopCamera();
        return "Camera stopped.";

      default:
        return "Unknown action.";
    }
  }

  async function runBrainTool(use) {
    try {
      if (use.name === "weather") {
        return await weatherForBrain(use.input && use.input.city);
      }

      return runDashboardAction(use.input);

    } catch (error) {
      return "Tool failed: " + (error && error.message ? error.message : "unknown error");
    }
  }

  // ---------- Which AI answers: Claude or Gemini ----------

  // A Gemini key starts with "AIza". Anything else is treated as a Claude key.
  // A proxy URL always means Claude, because the proxy forwards to Claude.
  function activeProvider() {
    if (settings.proxyUrl) return "claude";
    return /^AIza/.test(settings.apiKey) ? "gemini" : "claude";
  }

  function providerLabel() {
    return activeProvider() === "gemini" ? "GEMINI" : "CLAUDE";
  }

  // One request helper with a timeout. Errors carry the HTTP status and the service's message.
  async function requestJson(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);

    try {
      const response = await fetch(url, Object.assign({}, options, { signal: controller.signal }));

      if (!response.ok) {
        let detail = "";

        try {
          const body = await response.json();
          detail = body && body.error && body.error.message ? body.error.message : "";
        } catch (parseError) {}

        const error = new Error(detail || "HTTP " + response.status);
        error.status = response.status;
        throw error;
      }

      return await response.json();

    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- Claude ----------

  async function callClaude(messages) {
    const url = settings.proxyUrl || "https://api.anthropic.com/v1/messages";

    const headers = {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01"
    };

    // With a proxy, the proxy holds the key. Otherwise the key goes straight to the API.
    if (!settings.proxyUrl) {
      headers["x-api-key"] = settings.apiKey;
      headers["anthropic-dangerous-direct-browser-access"] = "true";
    }

    return requestJson(url, {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        model: settings.model,
        max_tokens: 400,
        system: buildSystemPrompt(),
        tools: BRAIN_TOOLS,
        messages: messages
      })
    });
  }

  // ---------- Gemini (free tier) ----------

  const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

  let geminiModels = null;
  let geminiModelIndex = 0;
  let geminiToolsOk = true;

  function resetGeminiState() {
    geminiModels = null;
    geminiModelIndex = 0;
    geminiToolsOk = true;
  }

  // If the model box holds a Gemini model name, use exactly that one.
  function requestedGeminiModel() {
    const model = (settings.model || "").trim();
    return /^(models\/)?gemini/i.test(model) ? model.replace(/^models\//, "") : "";
  }

  // Model names change often, so ask the key which models it can use and
  // try the newest Flash model first, then older ones.
  function pickGeminiModels(list) {
    const names = (Array.isArray(list) ? list : [])
      .filter((m) => (m.supportedGenerationMethods || []).indexOf("generateContent") !== -1)
      .map((m) => String(m.name || "").replace(/^models\//, ""));

    const strict = names.filter((n) => /^gemini-\d+(\.\d+)?-flash(-lite)?$/.test(n));

    const pool = strict.length
      ? strict
      : names.filter((n) => {
          return /flash/.test(n) &&
            !/tts|image|live|audio|transcribe|embed|translate|robotics|computer|native|omni|preview/.test(n);
        });

    const score = (name) => {
      const version = parseFloat((name.match(/^gemini-(\d+(?:\.\d+)?)/) || [])[1]) || 0;
      return version * 10 + (/lite/.test(name) ? 0 : 1);
    };

    return pool.sort((a, b) => score(b) - score(a));
  }

  async function discoverGeminiModels() {
    const manual = requestedGeminiModel();
    if (manual) return [manual];

    const data = await requestJson(
      GEMINI_BASE + "/models?pageSize=200&key=" + encodeURIComponent(settings.apiKey),
      { method: "GET" }
    );

    const models = pickGeminiModels(data && data.models);

    if (!models.length) {
      const error = new Error("No usable Gemini model found for this key.");
      error.code = "nomodel";
      throw error;
    }

    return models;
  }

  function geminiFunctionDeclarations() {
    return BRAIN_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema
    }));
  }

  async function callGemini(contents) {
    if (!geminiModels) {
      geminiModels = await discoverGeminiModels();
      geminiModelIndex = 0;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const model = geminiModels[geminiModelIndex];

      const body = {
        systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
        contents: contents,
        generationConfig: { maxOutputTokens: 1200 }
      };

      if (geminiToolsOk) {
        body.tools = [{ functionDeclarations: geminiFunctionDeclarations() }];
      }

      try {
        return await requestJson(
          GEMINI_BASE + "/models/" + encodeURIComponent(model) +
            ":generateContent?key=" + encodeURIComponent(settings.apiKey),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body)
          }
        );

     } catch (error) {
        const message = String((error && error.message) || "");
        const keyProblem = /api[ _]key/i.test(message);

        // This model is not available to the key (or has no free quota): try the next one.
        const modelProblem = !keyProblem && (
          error.status === 404 ||
          error.status === 403 ||
          (error.status === 429 && /limit:\s*0/.test(message))
        );

        if (modelProblem && geminiModelIndex < geminiModels.length - 1) {
          geminiModelIndex++;
          continue;
        }

        // This model rejected tool calling: carry on without tools.
        if (!keyProblem && error.status === 400 && geminiToolsOk && /function|tool/i.test(message)) {
          geminiToolsOk = false;
          continue;
        }

        throw error;
      }
    }

    throw new Error("Gemini did not answer.");
  }

  // ---------- One shape for both AIs ----------

  const BRAIN_PROVIDERS = {
    claude: {
      start(history, question) {
        return history
          .map((item) => ({ role: item.role, content: item.text }))
          .concat([{ role: "user", content: question }]);
      },

      async call(conversation) {
        const data = await callClaude(conversation);
        const blocks = Array.isArray(data.content) ? data.content : [];

        return {
          text: blocks.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim(),
          calls: blocks
            .filter((b) => b.type === "tool_use")
            .map((b) => ({ id: b.id, name: b.name, input: b.input })),
          wantsTools: data.stop_reason === "tool_use",
          raw: blocks
        };
      },

      assistantMessage(turn) {
        return { role: "assistant", content: turn.raw };
      },

      toolResultMessage(calls, outputs) {
        return {
          role: "user",
          content: calls.map((call, index) => ({
            type: "tool_result",
            tool_use_id: call.id,
            content: outputs[index]
          }))
        };
      }
    },

    gemini: {
      start(history, question) {
        return history
          .map((item) => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.text }]
          }))
          .concat([{ role: "user", parts: [{ text: question }] }]);
      },

      async call(conversation) {
        const data = await callGemini(conversation);
        const candidate = data && data.candidates && data.candidates[0];

        if (!candidate || !candidate.content) {
          const blocked = data && data.promptFeedback && data.promptFeedback.blockReason;
          const error = new Error(blocked ? "Blocked: " + blocked : "Empty answer");
          error.code = blocked ? "blocked" : "empty";
          throw error;
        }

        const parts = candidate.content.parts || [];

        return {
          text: parts
            .filter((p) => typeof p.text === "string" && !p.thought)
            .map((p) => p.text)
            .join(" ")
            .trim(),
          calls: parts
            .filter((p) => p.functionCall)
            .map((p, index) => ({
              id: "call_" + index,
              name: p.functionCall.name,
              input: p.functionCall.args || {}
            })),
          wantsTools: parts.some((p) => p.functionCall),
          raw: candidate.content
        };
      },

      // Gemini wants its own answer sent back untouched (it can carry hidden state).
      assistantMessage(turn) {
        return turn.raw;
      },

      toolResultMessage(calls, outputs) {
        return {
          role: "user",
          parts: calls.map((call, index) => ({
            functionResponse: {
              name: call.name,
              response: { result: outputs[index] }
            }
          }))
        };
      }
    }
  };

  function brainErrorMessage(error) {
    const message = String((error && error.message) || "");

    if (error && error.name === "AbortError") {
      return "The AI took too long to answer, sir. Please try again.";
    }

    if (error && error.code === "blocked") {
      return "I am not able to answer that one, sir.";
    }

    if (error && error.code === "empty") {
      return "I did not get an answer back, sir. Please try again.";
    }

    if (error && error.code === "nomodel") {
      return "I could not find an AI model that this key can use, sir.";
    }

    if (error && (error.status === 401 ||
        ((error.status === 400 || error.status === 403) && /api[ _]key/i.test(message)))) {
      return "My AI key was rejected, sir. Please check it in System Settings.";
    }

    if (error && error.status === 429) {
      return "The AI service is busy or the free limit was reached, sir. Please wait a minute and try again.";
    }

    if (error && error.status) {
      return "The AI service returned an error, sir: " + message.slice(0, 120);
    }

    return "I could not reach the AI service, sir. Check your connection or the proxy URL.";
  }

  async function askBrain(question) {
    if (!question) return;

    if (!hasBrain()) {
      respond("My AI brain is not connected yet, sir. Add an API key in System Settings.");
      return;
    }

    if (brainBusy) {
      respond("One moment, sir. I am still working on your last question.");
      return;
    }

    brainBusy = true;
    setText("output", settings.name.toUpperCase() + ": THINKING...");
    setText("systemStatus", "THINKING...");

    try {
      const provider = BRAIN_PROVIDERS[activeProvider()];
      const conversation = provider.start(brainHistory, question);
      let finalText = "";

      // The AI may ask to use the dashboard or weather tool a few times before it answers.
      for (let round = 0; round < 4; round++) {
        const turn = await provider.call(conversation);

        if (turn.text) finalText = turn.text;

        if (!turn.wantsTools || !turn.calls.length) break;

        conversation.push(provider.assistantMessage(turn));

        const outputs = [];

        for (const call of turn.calls) {
          outputs.push(await runBrainTool({ name: call.name, input: call.input }));
        }

        conversation.push(provider.toolResultMessage(turn.calls, outputs));
      }

      if (!finalText) {
        finalText = settings.language === "ta" ? "செய்துவிட்டேன்." : "Done, sir.";
      }

      brainHistory.push(
        { role: "user", text: question },
        { role: "assistant", text: finalText }
      );

      while (brainHistory.length > 12) brainHistory.splice(0, 2);

      respond(finalText, "ALL SYSTEMS OPERATIONAL");

    } catch (error) {
      console.warn("Brain error:", error);
      respond(brainErrorMessage(error), "AI ERROR");

    } finally {
      brainBusy = false;
    }
  }

  // ---------- Language (English / Tamil) ----------

  const LANGUAGES = {
    en: { label: "English", speech: "en-IN" },
    ta: { label: "தமிழ் (Tamil)", speech: "ta-IN" }
  };

  const LANGUAGE_ORDER = ["en", "ta"];

  function languageInstruction() {
    return settings.language === "ta"
      ? "Always reply in Tamil (தமிழ்) using Tamil script, even if the user writes in English, in short natural sentences that sound good when spoken. "
      : "Reply in English, unless the user writes to you in Tamil, in which case reply in Tamil script. ";
  }

  function applyLanguage(code) {
    if (!LANGUAGES[code]) code = DEFAULTS.language;

    settings.language = code;

    // The microphone listens in the chosen language.
    if (recognition) recognition.lang = LANGUAGES[code].speech;

    document.querySelectorAll(".lang-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.lang === code);
    });

    refreshSummaries();
  }

  function setLanguage(code) {
    applyLanguage(code);
    saveSettings();

    // Restart listening so it picks up the new language.
    if (recognition && wantListening) {
      try { recognition.stop(); } catch (error) {}
    }
  }

  function renderLanguageList() {
    const list = $("languageList");
    if (!list) return;

    list.textContent = "";

    LANGUAGE_ORDER.forEach((code) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "lang-chip";
      chip.dataset.lang = code;
      chip.textContent = LANGUAGES[code].label;
      chip.addEventListener("click", () => setLanguage(code));

      list.appendChild(chip);
    });
  }

  // Finds an installed voice for English or Tamil.
  function pickVoice(language) {
    if (!window.speechSynthesis || !window.speechSynthesis.getVoices) return null;

    const voices = window.speechSynthesis.getVoices() || [];
    const lang = (voice) => String(voice.lang || "").toLowerCase().replace("_", "-");

    if (language === "ta") {
      return voices.find((voice) => lang(voice).indexOf("ta") === 0) || null;
    }

    return voices.find((voice) => lang(voice) === "en-in") || null;
  }

  // ---------- Themes ----------

  const THEMES = {
    obsidian: { label: "Obsidian Gold", swatch: "#c9a961", atmosphere: 0xc9a961 },
    porcelain: { label: "Porcelain", swatch: "#1f4e79", atmosphere: 0x6fa3d8 },
    midnight: { label: "Midnight Platinum", swatch: "#b4c2e0", atmosphere: 0x8aa4d6 },
    emerald: { label: "Emerald Noir", swatch: "#5ec4a0", atmosphere: 0x3fbf94 },
    classic: { label: "Classic Cyan", swatch: "#24caff", atmosphere: 0x168bff }
  };

  const THEME_ORDER = ["obsidian", "porcelain", "midnight", "emerald", "classic"];

  function applyTheme(name) {
    if (!THEMES[name]) name = DEFAULTS.theme;

    settings.theme = name;
    document.documentElement.setAttribute("data-theme", name);

    // The glow around the globe follows the theme too.
    if (atmosphere && atmosphere.material && atmosphere.material.color) {
      atmosphere.material.color.set(THEMES[name].atmosphere);
    }

    document.querySelectorAll(".theme-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.theme === name);
    });

    refreshSummaries();
  }

  function setTheme(name) {
    applyTheme(name);
    saveSettings();
  }

  function cycleTheme() {
    const index = THEME_ORDER.indexOf(settings.theme);
    const next = THEME_ORDER[(index + 1) % THEME_ORDER.length];

    setTheme(next);

    return THEMES[next].label;
  }

  function renderThemeList() {
    const list = $("themeList");
    if (!list) return;

    list.textContent = "";

    THEME_ORDER.forEach((name) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "theme-chip";
      chip.dataset.theme = name;

      const swatch = document.createElement("i");
      swatch.className = "swatch";
      swatch.style.background = THEMES[name].swatch;

      const label = document.createElement("span");
      label.textContent = THEMES[name].label;

      chip.append(swatch, label);
      chip.addEventListener("click", () => setTheme(name));

      list.appendChild(chip);
    });

    const cycle = $("themeCycle");
    if (cycle) cycle.addEventListener("click", cycleTheme);
  }

  function initializeSettings() {
    loadSettings();
    renderThemeList();
    applyTheme(settings.theme);
    renderLanguageList();
    applyLanguage(settings.language);
    applyName();
    setText("output", personalize("Good day, sir. All systems are ready."));

    const fields = {
      setName: "name",
      setTitle: "title",
      setKey: "apiKey",
      setModel: "model",
      setProxy: "proxyUrl"
    };

    Object.keys(fields).forEach((id) => {
      const input = $(id);
      if (input) input.value = settings[fields[id]];
    });

    updateBrainStatus();

    const saveButton = $("settingsSave");
    const clearButton = $("settingsClear");

    if (saveButton) {
      saveButton.addEventListener("click", () => {
        Object.keys(fields).forEach((id) => {
          const input = $(id);
          if (!input) return;

          const key = fields[id];
          settings[key] = input.value.trim() || DEFAULTS[key];
        });

        resetGeminiState();
        brainHistory.length = 0;

        const stored = saveSettings();
        applyName();
        updateBrainStatus();

        setText(
          "settingsStatus",
          (stored ? "SAVED · " : "SAVED FOR THIS SESSION ONLY · ") +
            (hasBrain()
              ? "AI BRAIN CONNECTED · " + providerLabel()
              : "AI BRAIN NOT CONNECTED")
        );
      });
    }

    if (clearButton) {
      clearButton.addEventListener("click", () => {
        settings.apiKey = "";
        settings.proxyUrl = "";
        brainHistory.length = 0;
        resetGeminiState();

        if ($("setKey")) $("setKey").value = "";
        if ($("setProxy")) $("setProxy").value = "";

        saveSettings();
        setText("settingsStatus", "KEY CLEARED · AI BRAIN NOT CONNECTED");
      });
    }
  }

  function initializeAsk() {
    const form = $("askForm");
    const input = $("askInput");
    if (!form || !input) return;

    form.addEventListener("submit", (event) => {
      event.preventDefault();

      const value = input.value.trim();
      if (!value) return;

      input.value = "";
      setText("voiceHeard", "TYPED: \"" + value.toUpperCase() + "\"");
      handleVoiceCommand(value);
    });
  }

  // ==========================================
  // 1. CLOCK
  // ==========================================

  function initializeClock() {
    const clock = $("clock");
    const date = $("date");
    if (!clock || !date) return;

    function updateClock() {
      const now = new Date();

      clock.textContent = now.toLocaleTimeString("en-IN", {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });

      date.textContent = now.toDateString().toUpperCase();
    }

    updateClock();
    setInterval(updateClock, 1000);
  }

  // ==========================================
  // INSTALL AS AN APP (PWA)
  // ==========================================

  let installPrompt = null;

  // Chrome and Edge fire this once the page can be installed. It can arrive
  // before the page finishes starting, so it is caught right away.
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
    updateInstallUi();
  });

  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    updateInstallUi();
    respond("JARVIS is installed, sir. You can open it from your home screen.");
  });

  function isStandalone() {
    return !!(
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      (window.navigator && window.navigator.standalone === true)
    );
  }

  function installEnvironment() {
    const nav = window.navigator || {};
    const agent = String(nav.userAgent || "");

    return {
      ios: /iphone|ipad|ipod/i.test(agent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1),
      inApp: /FBAN|FBAV|Instagram|WhatsApp|Telegram|Line\/|; wv\)|GSA\//i.test(agent),
      secure: !!window.isSecureContext || (window.location && window.location.protocol === "https:")
    };
  }

  function updateInstallUi() {
    const info = $("installInfo");
    const button = $("installApp");
    const top = $("installTop");
    const env = installEnvironment();

    let message;
    let summary = "Add JARVIS to your home screen";
    let canTap = true;

    if (isStandalone()) {
      message = "<b>INSTALLED.</b> You are already using JARVIS as an app.";
      summary = "Installed";
      canTap = false;
    } else if (installPrompt) {
      message = "<b>READY.</b> Tap INSTALL JARVIS, then confirm.";
    } else if (!env.secure) {
      message = "Installing needs a secure <b>https://</b> address. Open the published site (for example your github.io link), not a local file.";
    } else if (env.inApp) {
      message = "You are inside another app's browser. Open this page in <b>Chrome</b> (Android) or <b>Safari</b> (iPhone), then install.";
    } else if (env.ios) {
      message = "<b>iPhone / iPad:</b> open this page in <b>Safari</b>, tap the <b>Share</b> button (square with an arrow), then <b>Add to Home Screen</b>.";
    } else {
      message = "<b>Android (Chrome):</b> tap the <b>⋮</b> menu, then <b>Install app</b> or <b>Add to Home screen</b>. " +
        "If it is missing, keep this page open for 10 seconds, reload once, and look again. " +
        "<b>Computer:</b> use the install icon at the right end of the address bar.";
    }

    if (info) info.innerHTML = message;
    setText("sumInstall", summary);
    if (button) button.hidden = !canTap;
    if (top) top.hidden = !installPrompt || isStandalone();
  }

  async function runInstall() {
    if (!installPrompt) {
      // No automatic prompt on this browser: open the steps instead.
      const section = $("installSection");
      if (section) section.open = true;
      showView("settings");
      return;
    }

    const prompt = installPrompt;
    installPrompt = null;

    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch (error) {
      console.warn("Install prompt failed:", error);
    }

    updateInstallUi();
  }

  function initializeInstall() {
    const button = $("installApp");
    const top = $("installTop");

    if (button) button.addEventListener("click", runInstall);

    if (top) {
      top.addEventListener("click", () => {
        showView("settings");
        runInstall();
      });
    }

    updateInstallUi();
  }

  // ==========================================
  // TABS: HOME / WORLD / VISION / SETTINGS
  // ==========================================

  const VIEW_NAMES = ["home", "world", "vision", "settings"];

  function showView(name) {
    if (VIEW_NAMES.indexOf(name) === -1) name = "home";

    document.querySelectorAll(".view").forEach((view) => {
      view.classList.toggle("active", view.dataset.view === name);
    });

    document.querySelectorAll("[data-view-btn]").forEach((tab) => {
      const on = tab.dataset.viewBtn === name;
     tab.classList.toggle("on", on);

      if (on) {
        tab.setAttribute("aria-current", "page");
      } else {
        tab.removeAttribute("aria-current");
      }
    });

    try { window.scrollTo(0, 0); } catch (error) {}
  }

  // WORLD has two sub-pages: weather, and day and night.
  function showSubview(name) {
    document.querySelectorAll("[data-subview]").forEach((panel) => {
      panel.hidden = panel.dataset.subview !== name;
    });

    document.querySelectorAll(".seg button").forEach((button) => {
      button.classList.toggle("on", button.dataset.sub === name);
    });
  }

  function initializeTabs() {
    document.querySelectorAll("[data-view-btn]").forEach((tab) => {
      tab.addEventListener("click", () => showView(tab.dataset.viewBtn));
    });

    document.querySelectorAll("[data-goto]").forEach((link) => {
      link.addEventListener("click", () => showView(link.dataset.goto));
    });

    document.querySelectorAll(".seg button").forEach((button) => {
      button.addEventListener("click", () => showSubview(button.dataset.sub));
    });

    showView("home");
  }

  // ==========================================
  // 2. VOICE OUTPUT
  // ==========================================

  function speak(message) {
    if (!voiceEnabled) return;

    if (!window.speechSynthesis) {
      console.warn("Speech synthesis unavailable.");
      return;
    }

    window.speechSynthesis.cancel();

    const text = personalize(message);
    const isTamil = /[\u0B80-\u0BFF]/.test(text);
    const speech = new SpeechSynthesisUtterance(text);

    if (isTamil) {
      const tamilVoice = pickVoice("ta");

      speech.lang = "ta-IN";
      speech.rate = 0.9;
      speech.pitch = 1;

      if (tamilVoice) {
        speech.voice = tamilVoice;
      } else {
        // Without an installed Tamil voice the phone would stay silent or mumble.
        setText("voiceStatus", "NO TAMIL VOICE INSTALLED · SEE SETTINGS NOTE");
        console.warn("No Tamil (ta-IN) speech voice found on this device.");
      }
    } else {
      speech.rate = 0.95;
      speech.pitch = 0.85;
    }

    speech.volume = 1;

    speech.onstart = () => {
      const circle = $("voiceCircle");
      if (circle) circle.classList.add("speaking");
      setText("voiceStatus", settings.name.toUpperCase() + " SPEAKING");
    };

    speech.onend = () => {
      const circle = $("voiceCircle");
      if (circle) circle.classList.remove("speaking");
      if (!(isTamil && !pickVoice("ta"))) setText("voiceStatus", "VOICE SYSTEM READY");
      // don't let the microphone hear JARVIS's own voice
      ignoreUntil = Date.now() + 800;
    };

    window.speechSynthesis.speak(speech);
  }

  function respond(message, status) {
    setText("output", settings.name.toUpperCase() + ": " + personalize(message));
    if (status) setText("systemStatus", status);
    speak(message);
  }

  function initializeVoice() {
    const voiceToggle = $("voiceToggle");
    const voiceTest = $("voiceTest");

    if (voiceToggle) {
      voiceToggle.addEventListener("click", () => {
        voiceEnabled = !voiceEnabled;

        voiceToggle.textContent = voiceEnabled
          ? "🔇 DISABLE VOICE"
          : "🔊 ENABLE VOICE";

        setText(
          "voiceStatus",
          voiceEnabled ? "VOICE SYSTEM ACTIVE" : "VOICE SYSTEM MUTED"
        );

        if (voiceEnabled) {
          speak("Good day, sir. JARVIS is online.");
        } else if (window.speechSynthesis) {
          window.speechSynthesis.cancel();
          const circle = $("voiceCircle");
          if (circle) circle.classList.remove("speaking");
        }
      });
    }

    if (voiceTest) {
      voiceTest.addEventListener("click", () => {
        if (!voiceEnabled) {
          respond("Please enable voice first, sir.");
          return;
        }
        speak("Hello, sir. All systems are functioning normally.");
      });
    }
  }

  // ==========================================
  // 3. EARTH MODULE
  // ==========================================

  function hideLoading() {
    const loading = $("earth-loading");
    if (loading) loading.style.display = "none";
  }

  function shortestAngle(angle) {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  }

  function clampRotationX() {
    if (!earth) return;
    earth.rotation.x = Math.max(-1.3, Math.min(1.3, earth.rotation.x));
  }

  function loadEarthTexture(index) {
    if (index >= TEXTURE_URLS.length) {
      console.warn("All Earth texture URLs failed. Using plain blue globe.");
      setText("earth-status", "TEXTURE OFFLINE - BASIC GLOBE ACTIVE");
      return;
    }

    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");

    loader.load(
      TEXTURE_URLS[index],

      (texture) => {
        texture.encoding = THREE.sRGBEncoding;
        earth.material.map = texture;
        earth.material.color.set(0xffffff);
        earth.material.needsUpdate = true;
        setText("earth-status", "AUTO ROTATION ACTIVE");
        console.log("JARVIS: Earth texture loaded from", TEXTURE_URLS[index]);
      },

      undefined,

      (error) => {
        console.warn("Earth texture failed:", TEXTURE_URLS[index], error);
        loadEarthTexture(index + 1);
      }
    );
  }

  function resizeEarth() {
    const container = $("earth-container");
    if (!renderer || !camera || !container) return;

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  }

  function animateEarth(time) {
    requestAnimationFrame(animateEarth);

    if (!renderer || !scene || !camera) return;

    if (earth) {
      if (focusTarget) {
        // glide to a chosen location (a tapped city)
        const dy = shortestAngle(focusTarget.y - earth.rotation.y);
        const dx = focusTarget.x - earth.rotation.x;

        earth.rotation.y += dy * 0.08;
        earth.rotation.x += dx * 0.08;

        if (Math.abs(dy) < 0.002 && Math.abs(dx) < 0.002) {
          focusTarget = null;
        }
      } else if (rotating && !dragging && !handControlling) {
        earth.rotation.y += 0.002;
      }
    }

    // pulse the selected city marker
    if (pulseTarget && weatherVisible) {
      const t = (time || 0) / 1000;
      pulseTarget.scale.setScalar(pulseTarget.userData.size * (1.7 + 0.35 * Math.sin(t * 4)));
    }

    renderer.render(scene, camera);
  }

  function initializeEarth() {
    const container = $("earth-container");

    if (!container) {
      console.error("Earth container not found.");
      return;
    }

    if (!window.THREE) {
      setText("earth-loading", "3D ENGINE NOT LOADED");
      console.error("Three.js unavailable. Check the CDN script tag.");
      return;
    }

    try {
      const width = container.clientWidth || 300;
      const height = container.clientHeight || 300;

      scene = new THREE.Scene();

      camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
      camera.position.set(0, 0, DEFAULT_CAMERA_Z);

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.outputEncoding = THREE.sRGBEncoding;

      container.appendChild(renderer.domElement);

      // LIGHTING
      scene.add(new THREE.AmbientLight(0xffffff, 1.2));

      const sunlight = new THREE.PointLight(0x9fe6ff, 1.6);
      sunlight.position.set(3, 2, 4);
      scene.add(sunlight);

      // EARTH (blue globe first, texture is applied when it arrives)
      earth = new THREE.Mesh(
        new THREE.SphereGeometry(1, 64, 64),
        new THREE.MeshStandardMaterial({
          color: 0x1688cc,
          roughness: 1,
          metalness: 0
        })
      );
      scene.add(earth);

      // ATMOSPHERE
      atmosphere = new THREE.Mesh(
        new THREE.SphereGeometry(1.075, 64, 64),
        new THREE.MeshBasicMaterial({
          color: 0x168bff,
          transparent: true,
          opacity: 0.16,
          side: THREE.BackSide
        })
      );
      scene.add(atmosphere);

      animateEarth();
      hideLoading();
      setText("earth-status", "LOADING EARTH TEXTURE...");

      loadEarthTexture(0);

      // TOUCH / MOUSE ROTATION
      let previousX = 0;
      let previousY = 0;
      const canvas = renderer.domElement;
      canvas.style.touchAction = "none";

      canvas.addEventListener("pointerdown", (event) => {
        dragging = true;
        focusTarget = null;
        tapStart = { x: event.clientX, y: event.clientY, t: Date.now() };
        previousX = event.clientX;
        previousY = event.clientY;
        try { canvas.setPointerCapture(event.pointerId); } catch (e) {}
      });

      canvas.addEventListener("pointermove", (event) => {
        if (!dragging || !earth) return;

        const dx = event.clientX - previousX;
        const dy = event.clientY - previousY;

        earth.rotation.y += dx * 0.008;
        earth.rotation.x += dy * 0.008;
        clampRotationX();

        previousX = event.clientX;
        previousY = event.clientY;
      });

      canvas.addEventListener("pointerup", (event) => {
        dragging = false;

        // A short tap with almost no movement selects a city marker.
        if (tapStart &&
            Math.hypot(event.clientX - tapStart.x, event.clientY - tapStart.y) < 6 &&
            Date.now() - tapStart.t < 600) {
          handleGlobeTap(event);
        }

        tapStart = null;
      });

      canvas.addEventListener("pointercancel", () => {
        dragging = false;
        tapStart = null;
      });

      // WHEEL ZOOM
      canvas.addEventListener("wheel", (event) => {
        event.preventDefault();
        zoomEarth(event.deltaY * 0.003);
      }, { passive: false });

      // AUTO ROTATE BUTTON
      const rotateButton = $("rotate-earth");
      if (rotateButton) {
        rotateButton.addEventListener("click", (event) => {
          event.preventDefault();
          rotating = !rotating;
          focusTarget = null;
          setText(
            "earth-status",
            rotating ? "AUTO ROTATION ACTIVE" : "ROTATION PAUSED"
          );
        });
      }

      // RESET BUTTON
      const resetButton = $("reset-earth");
      if (resetButton) {
        resetButton.addEventListener("click", (event) => {
          event.preventDefault();
          resetEarth();
        });
      }

      // RESIZE
      if (window.ResizeObserver) {
        new ResizeObserver(resizeEarth).observe(container);
      } else {
        window.addEventListener("resize", resizeEarth);
      }

      console.log("JARVIS: Earth module initialized.");

    } catch (error) {
      console.error("Earth initialization error:", error);
      const loading = $("earth-loading");
      if (loading) loading.style.display = "grid";
      setText("earth-loading", "EARTH MODULE ERROR (WebGL?)");
    }
  }

  // ==========================================
  // 4. EARTH CONTROL FUNCTIONS
  // ==========================================

  function activateEarth() {
    rotating = true;
    focusTarget = null;
    setText("earth-status", "GLOBAL MONITORING ACTIVE");
    respond("Earth monitoring module activated, sir.", "EARTH MODULE ACTIVE");
  }

  function pauseEarth() {
    rotating = false;
    setText("earth-status", "ROTATION PAUSED");
    respond("Earth rotation paused, sir.", "ROTATION PAUSED");
  }

  function toggleRotation() {
    if (rotating) {
      pauseEarth();
    } else {
      activateEarth();
    }
  }

  function resetEarth() {
    if (earth) earth.rotation.set(0, 0, 0);
    if (camera) camera.position.set(0, 0, DEFAULT_CAMERA_Z);
    rotating = true;
    focusTarget = null;
    setText("earth-status", "AUTO ROTATION ACTIVE");
  }

  function zoomEarth(amount) {
    if (!camera) return;
    camera.position.z = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, camera.position.z + amount)
    );
  }

  // ==========================================
  // 5. WORLD WEATHER + DAY / NIGHT
  // ==========================================

  // Converts latitude / longitude to a point on the globe.
  // Matches the way three.js wraps an equirectangular texture.
  function latLonToVector3(lat, lon, radius) {
    const phi = (90 - lat) * Math.PI / 180;
    const theta = (lon + 180) * Math.PI / 180;

    return new THREE.Vector3(
      -radius * Math.sin(phi) * Math.cos(theta),
      radius * Math.cos(phi),
      radius * Math.sin(phi) * Math.sin(theta)
    );
  }

  // Turns the globe so a point faces the camera.
  function focusPoint(lat, lon) {
    if (!earth) return;

    const v = latLonToVector3(lat, lon, 1);
    const horizontal = Math.hypot(v.x, v.z);

    focusTarget = {
      x: Math.atan2(v.y, horizontal),
      y: Math.atan2(-v.x, v.z)
    };

    rotating = false;
    handControlling = false;

    if (camera) camera.position.z = Math.min(camera.position.z, 2.5);
  }

  // ---------- Weather data (Open-Meteo, free, no key) ----------

  const WEATHER_CITIES = [
    { name: "Mumbai", country: "India", lat: 19.08, lon: 72.88 },
    { name: "Chennai", country: "India", lat: 13.08, lon: 80.27 },
    { name: "Dindigul", country: "Tamil Nadu, India", lat: 10.37, lon: 77.98, aliases: ["dindugul", "dindigal"] },
    { name: "Dubai", country: "UAE", lat: 25.2, lon: 55.27 },
    { name: "Moscow", country: "Russia", lat: 55.76, lon: 37.62 },
    { name: "London", country: "UK", lat: 51.51, lon: -0.13 },
    { name: "Reykjavik", country: "Iceland", lat: 64.15, lon: -21.94 },
    { name: "Cairo", country: "Egypt", lat: 30.04, lon: 31.24 },
    { name: "Nairobi", country: "Kenya", lat: -1.29, lon: 36.82 },
    { name: "Beijing", country: "China", lat: 39.9, lon: 116.41 },
    { name: "Singapore", country: "Singapore", lat: 1.35, lon: 103.82 },
    { name: "Tokyo", country: "Japan", lat: 35.68, lon: 139.69 },
    { name: "Sydney", country: "Australia", lat: -33.87, lon: 151.21 },
    { name: "Los Angeles", country: "USA", lat: 34.05, lon: -118.24 },
    { name: "New York", country: "USA", lat: 40.71, lon: -74.01 },
    { name: "São Paulo", country: "Brazil", lat: -23.55, lon: -46.63 }
  ];

  const WEATHER_CODES = {
    0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
    56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain",
    66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Rain showers", 81: "Rain showers", 82: "Violent rain showers",
    85: "Snow showers", 86: "Snow showers",
    95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail"
  };

  function conditionText(code) {
    return WEATHER_CODES[code] || "Unknown conditions";
  }

  // -10°C is blue, 40°C is red.
  function tempHue(temp) {
    const t = Math.max(-10, Math.min(40, temp));
    return Math.round(220 - ((t + 10) / 50) * 220);
  }

  // The colour comes from CSS (hue here, lightness from the theme),
  // so changing theme recolours the temperatures instantly.
  function paintTemp(element, temp) {
    element.style.setProperty("--hue", String(tempHue(temp)));
    element.classList.add("temp-colored");
  }

  function tempColor(temp) {
    return new THREE.Color().setHSL(tempHue(temp) / 360, 0.9, 0.55);
  }

  function normalizeName(text) {
    return String(text)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  }

  async function fetchJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // One request can carry many places. Returns one weather object per place.
  async function fetchWeather(places) {
    const url = "https://api.open-meteo.com/v1/forecast" +
      "?latitude=" + places.map((p) => p.lat).join(",") +
      "&longitude=" + places.map((p) => p.lon).join(",") +
      "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day" +
      "&timezone=auto";

    const data = await fetchJson(url);
    const list = Array.isArray(data) ? data : [data];

    return list.map((item) => {
      if (!item || !item.current) return null;

      return {
        temp: item.current.temperature_2m,
        feels: item.current.apparent_temperature,
        humidity: item.current.relative_humidity_2m,
        wind: item.current.wind_speed_10m,
        code: item.current.weather_code,
        isDay: item.current.is_day === 1
      };
    });
  }

  function weatherSummary(place) {
    const w = place.weather;

    if (!w) return "Weather data is not available for " + place.name + " right now.";

    return "In " + place.name + (place.country ? ", " + place.country : "") +
      " it is " + Math.round(w.temp) + " degrees and " +
      conditionText(w.code).toLowerCase() + ". It feels like " +
      Math.round(w.feels) + ", with " + Math.round(w.humidity) +
      " percent humidity and wind at " + Math.round(w.wind) +
      " kilometres per hour.";
  }

  // The summary as a spoken reply: "..., sir." with no doubled punctuation.
  function weatherReply(place) {
    return weatherSummary(place).replace(/\.$/, "") + ", sir.";
  }

  // ---------- Weather state on the globe ----------

  let pulseTarget = null;
  let markerGeometry = null;
  let hitGeometry = null;
  let raycaster = null;
  const pointerNdc = { x: 0, y: 0 };

  function disposeObject(object) {
    object.traverse((child) => {
      if (child.material && child.material.dispose) child.material.dispose();
    });
  }

  function makeCityMarker(place, color) {
    if (!markerGeometry) {
      markerGeometry = new THREE.SphereGeometry(1, 12, 12);
      hitGeometry = new THREE.SphereGeometry(0.04, 8, 8);
    }

    const size = 0.022;

    const dot = new THREE.Mesh(
      markerGeometry,
      new THREE.MeshBasicMaterial({ color: color })
    );
    dot.scale.setScalar(size);
    dot.userData.size = size;
    dot.userData.city = place;

    // A larger invisible ball makes small markers easy to tap.
    const hit = new THREE.Mesh(
      hitGeometry,
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    hit.userData.city = place;

    const group = new THREE.Group();
    group.add(dot);
    group.add(hit);
    group.position.copy(latLonToVector3(place.lat, place.lon, 1.012));
    group.userData.dot = dot;

    return group;
  }

  function removeCustomMarker() {
    if (customMarker && weatherGroup) {
      disposeObject(customMarker);
      weatherGroup.remove(customMarker);
    }

    customMarker = null;
  }

  function addCustomMarker(place) {
    removeCustomMarker();
    if (!weatherGroup || !window.THREE) return;

    const color = place.weather ? tempColor(place.weather.temp) : new THREE.Color(0xffffff);
    const marker = makeCityMarker(place, color);

    place.marker = marker.userData.dot;
    weatherGroup.add(marker);
    customMarker = marker;
  }

  function disposeWeatherMarkers() {
    if (weatherGroup) {
      disposeObject(weatherGroup);
      if (earth) earth.remove(weatherGroup);
    }

    weatherGroup = null;
    weatherMarkers = [];
    customMarker = null;
    pulseTarget = null;
  }

  function buildWeatherMarkers() {
    disposeWeatherMarkers();

    if (!earth || !window.THREE) return;

    weatherGroup = new THREE.Group();
    weatherGroup.visible = weatherVisible;

    weatherPlaces.forEach((place) => {
      const color = place.weather ? tempColor(place.weather.temp) : new THREE.Color(0x8899aa);
      const marker = makeCityMarker(place, color);

      place.marker = marker.userData.dot;
      weatherGroup.add(marker);
      weatherMarkers.push(marker);
    });

    earth.add(weatherGroup);

    // A searched city is not in the preset list, so put its marker back.
    if (selectedCity && selectedCity.custom) {
      addCustomMarker(selectedCity);
    }

    if (selectedCity && selectedCity.marker) {
      pulseTarget = selectedCity.marker;
    }
  }

  // ---------- Weather panel ----------

  // The one-line weather summary under the globe on the Home tab.
  function updateHomeWeather(place) {
    const w = place.weather;

    setText(
      "homeWx",
      w
        ? (place.name + " · " + Math.round(w.temp) + "°C · " + conditionText(w.code)).toUpperCase()
        : place.name.toUpperCase() + " · WEATHER UNAVAILABLE"
    );
  }

  function showWeatherCard(place) {
    const card = $("weatherCard");
    if (!card) return;

    card.textContent = "";

    const line = (className, text) => {
      const el = document.createElement("div");
      el.className = className;
      el.textContent = text;
      card.appendChild(el);
      return el;
    };

    const w = place.weather;

    updateHomeWeather(place);

    line("wx-city", (place.name + (place.country ? ", " + place.country : "")).toUpperCase());

    if (!w) {
      line("wx-cond", "WEATHER UNAVAILABLE");
      return;
    }

    const temp = line("wx-temp", Math.round(w.temp) + "°C");
    paintTemp(temp, w.temp);

    line("wx-cond", conditionText(w.code).toUpperCase() + " · " + (w.isDay ? "DAYTIME" : "NIGHT"));

    line(
      "wx-detail",
      "FEELS " + Math.round(w.feels) + "° · HUMIDITY " + Math.round(w.humidity) +
        "% · WIND " + Math.round(w.wind) + " KM/H"
    );
  }

  function renderWeatherList() {
    const list = $("weatherList");
    if (!list) return;

    list.textContent = "";

    weatherPlaces.forEach((place) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "wx-chip";

      const name = document.createElement("span");
      name.className = "wx-name";
      name.textContent = place.name;

      const temp = document.createElement("span");
      temp.className = "wx-chip-temp";

      if (place.weather) {
        temp.textContent = Math.round(place.weather.temp) + "°";
        paintTemp(temp, place.weather.temp);
      } else {
        temp.textContent = "--";
      }

      chip.append(name, temp);
      chip.addEventListener("click", () => selectPlace(place));

      list.appendChild(chip);
    });
  }

  // Shows a place on the globe and the card, without speaking.
  function showPlace(place) {
    if (pulseTarget) pulseTarget.scale.setScalar(pulseTarget.userData.size);

    selectedCity = place;
    pulseTarget = place.marker || null;

    focusPoint(place.lat, place.lon);
    showWeatherCard(place);
    setText("earth-status", "WEATHER: " + place.name.toUpperCase());
  }

  // Shows a place and reads out its weather.
  function selectPlace(place) {
    showPlace(place);
    respond(weatherReply(place), "WEATHER REPORT");
  }

  async function loadWeather() {
    setText("weatherUpdated", "CONTACTING OPEN-METEO...");

    try {
      const results = await fetchWeather(WEATHER_CITIES);

      weatherPlaces.forEach((place, index) => {
        place.weather = results[index] || null;
      });

      buildWeatherMarkers();
      renderWeatherList();

      // Home city: shown by default, without moving the globe or speaking.
      if (!selectedCity) {
        const home = weatherPlaces.find((p) => p.name === "Dindigul");

        if (home) {
          selectedCity = home;
          pulseTarget = home.marker || null;
        }
      }

      if (selectedCity) showWeatherCard(selectedCity);

      setText(
        "weatherUpdated",
        "UPDATED " + new Date().toLocaleTimeString("en-IN", { hour12: false })
      );

      console.log("JARVIS: weather loaded for " + weatherPlaces.length + " cities.");

    } catch (error) {
      console.warn("Weather feed failed:", error);
      setText("weatherUpdated", "WEATHER FEED UNREACHABLE · TAP REFRESH TO RETRY");
    }
  }

  // Finds a city (preset list first, then a world search) and its weather.
  async function resolvePlace(query) {
    const wanted = normalizeName(query);
    if (!wanted) return null;

    const preset = weatherPlaces.find((p) => {
      return normalizeName(p.name) === wanted || (p.aliases || []).includes(wanted);
    });
    if (preset && preset.weather) return preset;

    const geo = await fetchJson(
      "https://geocoding-api.open-meteo.com/v1/search?name=" +
        encodeURIComponent(query) + "&count=1&language=en&format=json"
    );

    const hit = geo && geo.results && geo.results[0];
    if (!hit) return null;

    const place = {
      name: hit.name,
      country: hit.country || hit.admin1 || "",
      lat: hit.latitude,
      lon: hit.longitude,
      custom: true,
      weather: null
    };

    const results = await fetchWeather([place]);
    place.weather = results[0] || null;

    return place;
  }

  async function lookupWeather(query) {
    setText("weatherUpdated", "SEARCHING " + query.toUpperCase() + "...");

    try {
      const place = await resolvePlace(query);

      if (!place) {
        respond("I could not find a city called " + query + ", sir.", "CITY NOT FOUND");
        return;
      }

      if (place.custom) addCustomMarker(place);

      selectPlace(place);

      setText(
        "weatherUpdated",
        "UPDATED " + new Date().toLocaleTimeString("en-IN", { hour12: false })
      );

    } catch (error) {
      console.warn("Weather lookup failed:", error);
      respond("I could not reach the weather service, sir.", "WEATHER ERROR");
    }
  }

  // Used by the AI brain: no speech, just the facts as text.
  async function weatherForBrain(city) {
    const place = await resolvePlace(String(city || ""));

    if (!place) return "City not found.";

    if (place.custom) addCustomMarker(place);

    showPlace(place);

    return weatherSummary(place);
  }

  // Tapping the globe selects the nearest city marker under the finger.
  function handleGlobeTap(event) {
    if (!renderer || !camera || !earth || !weatherGroup || !weatherVisible) return;
    if (!window.THREE || !THREE.Raycaster) return;

    if (!raycaster) raycaster = new THREE.Raycaster();

    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointerNdc, camera);

    const hits = raycaster.intersectObjects([earth], true);

    for (const hit of hits) {
      if (hit.object.userData && hit.object.userData.city) {
        selectPlace(hit.object.userData.city);
        return;
      }

      // The globe (or its night layer) is in front, so nothing behind it can be tapped.
      if (hit.object === earth || hit.object === nightOverlay) return;
    }
  }

  function initializeWeather() {
    weatherPlaces = WEATHER_CITIES.map((city) => Object.assign({}, city, { weather: null }));

    buildWeatherMarkers();
    renderWeatherList();

    const refresh = $("weatherRefresh");
    const toggle = $("weatherToggle");
    const form = $("weatherForm");
    const input = $("weatherInput");

    if (refresh) refresh.addEventListener("click", loadWeather);

    if (toggle) {
      toggle.addEventListener("click", () => {
        weatherVisible = !weatherVisible;
        if (weatherGroup) weatherGroup.visible = weatherVisible;

        toggle.textContent = weatherVisible ? "◉ HIDE MARKERS" : "○ SHOW MARKERS";
      });
    }

    if (form && input) {
      form.addEventListener("submit", (event) => {
        event.preventDefault();

        const value = input.value.trim();
        if (!value) return;

        input.value = "";
        lookupWeather(value);
      });
    }

    loadWeather();
    setInterval(loadWeather, WEATHER_REFRESH_MS);
  }

  // ---------- Day and night ----------

  // Where the Sun is directly overhead at a given moment (standard solar formulas).
  function subsolarPoint(timeMs) {
    const rad = Math.PI / 180;
    const d = timeMs / 86400000 - 10957.5;

    const meanLongitude = (280.460 + 0.9856474 * d) % 360;
    const meanAnomaly = ((357.528 + 0.9856003 * d) % 360) * rad;

    const eclipticLongitude =
      (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.020 * Math.sin(2 * meanAnomaly)) * rad;

    const obliquity = (23.439 - 0.0000004 * d) * rad;

    const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude));

    const rightAscension = Math.atan2(
      Math.cos(obliquity) * Math.sin(eclipticLongitude),
      Math.cos(eclipticLongitude)
    );

    const siderealTime = (280.46061837 + 360.98564736629 * d) % 360;

    let longitude = rightAscension / rad - siderealTime;
    longitude = ((longitude + 540) % 360) - 180;

    return { lat: declination / rad, lon: longitude };
  }

  function formatLatLon(lat, lon) {
    return Math.abs(lat).toFixed(1) + "°" + (lat >= 0 ? "N" : "S") + " " +
      Math.abs(lon).toFixed(1) + "°" + (lon >= 0 ? "E" : "W");
  }

  function sunTimeMs() {
    return Date.now() + sunShiftHours * 3600000;
  }

  function sunReport() {
    const sun = subsolarPoint(sunTimeMs());

    const lat = Math.abs(sun.lat).toFixed(1) + " degrees " + (sun.lat >= 0 ? "north" : "south");
    const lon = Math.abs(sun.lon).toFixed(1) + " degrees " + (sun.lon >= 0 ? "east" : "west");

    const preview = sunShiftHours
      ? " in your " + (sunShiftHours > 0 ? "+" : "") + sunShiftHours + " hour preview"
      : "";

    return "The Sun is directly overhead at " + lat + ", " + lon + preview + ".";
  }

  function buildNightOverlay() {
    if (!earth || !window.THREE || !THREE.ShaderMaterial) return;

    sunUniforms = { sunDir: { value: new THREE.Vector3(1, 0, 0) } };

    nightOverlay = new THREE.Mesh(
      new THREE.SphereGeometry(1.004, 64, 64),
      new THREE.ShaderMaterial({
        uniforms: sunUniforms,
        transparent: true,
        depthWrite: false,
        vertexShader:
          "varying vec3 vPos;" +
          "void main() {" +
          "  vPos = position;" +
          "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);" +
          "}",
        fragmentShader:
          "uniform vec3 sunDir;" +
          "varying vec3 vPos;" +
          "void main() {" +
          "  float d = dot(normalize(vPos), normalize(sunDir));" +
          "  float night = 1.0 - smoothstep(-0.18, 0.08, d);" +
          "  float twilight = (1.0 - smoothstep(0.0, 0.2, abs(d + 0.04))) * 0.22;" +
          "  vec3 col = mix(vec3(0.0, 0.03, 0.1), vec3(1.0, 0.55, 0.2), clamp(twilight * 3.0, 0.0, 1.0));" +
          "  gl_FragColor = vec4(col, night * 0.62 + twilight);" +
          "}"
      })
    );

    nightOverlay.visible = nightVisible;
    earth.add(nightOverlay);

    sunMarker = new THREE.Mesh(
      new THREE.SphereGeometry(1, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffd84a })
    );
    sunMarker.scale.setScalar(0.03);
    sunMarker.visible = nightVisible;
    earth.add(sunMarker);
  }

  function updateSun() {
    const time = sunTimeMs();
    const sun = subsolarPoint(time);

    if (sunUniforms) {
      sunUniforms.sunDir.value.copy(latLonToVector3(sun.lat, sun.lon, 1));
    }

    if (sunMarker) {
      sunMarker.position.copy(latLonToVector3(sun.lat, sun.lon, 1.02));
    }

    const when = new Date(time);

    setText("sunInfo", "SUN OVERHEAD · " + formatLatLon(sun.lat, sun.lon));

    setText(
      "sunTime",
      "UTC " + when.toISOString().slice(11, 16) + " · LOCAL " +
        when.toLocaleTimeString("en-IN", { hour12: false, hour: "2-digit", minute: "2-digit" })
    );

    setText(
      "shiftLabel",
      sunShiftHours === 0
        ? "TIME SHIFT: LIVE"
        : "TIME SHIFT: " + (sunShiftHours > 0 ? "+" : "") + sunShiftHours + " H"
    );
  }

  function setNight(on) {
    nightVisible = on;

    if (nightOverlay) nightOverlay.visible = on;
    if (sunMarker) sunMarker.visible = on;

    setText("nightToggle", on ? "☾ HIDE NIGHT" : "☀ SHOW NIGHT");
  }

  function initializeSun() {
    buildNightOverlay();
    updateSun();

    setInterval(() => {
      if (sunShiftHours === 0) updateSun();
    }, 30000);

    const slider = $("timeShift");
    const liveButton = $("shiftLive");
    const nightButton = $("nightToggle");

    if (slider) {
      slider.addEventListener("input", () => {
        sunShiftHours = parseFloat(slider.value) || 0;
        updateSun();
      });
    }

    if (liveButton) {
      liveButton.addEventListener("click", () => {
        sunShiftHours = 0;
        if (slider) slider.value = "0";
        updateSun();
      });
    }

    if (nightButton) {
      nightButton.addEventListener("click", () => setNight(!nightVisible));
    }
  }

  // ==========================================
  // 6. COMMAND CENTER
  // ==========================================

  function initializeCommands() {
    const commands = {
      earth: () => activateEarth(),

      scan: () => respond(
        "System diagnostics complete. All modules operational.",
        "DIAGNOSTICS COMPLETE"
      ),

      status: () => respond(
        "JARVIS is online. Systems functioning normally.",
        "ALL SYSTEMS OPERATIONAL"
      ),

      standby: () => {
        rotating = false;
        setText("earth-status", "ROTATION PAUSED");
        respond(
          "Entering standby mode. Awaiting your next command, sir.",
          "STANDBY MODE"
        );
      },

      reactor: () => respond(
        "Arc Reactor visualisation is running at full power.",
        "REACTOR ACTIVE"
      ),

      weather: () => {
        if (selectedCity) {
          respond(weatherReply(selectedCity), "WEATHER REPORT");
        } else {
          respond("Tap a city on the globe, sir, or say weather in Tokyo.", "WEATHER STANDBY");
        }
      },

      sun: () => respond(sunReport(), "SUN POSITION"),

      help: () => respond(
        "Voice commands: weather in Tokyo, where is the sun, toggle night, earth scan, zoom in, zoom out, reset, pause, resume, start camera, stop camera, and what time is it.",
        "HELP MODULE ACTIVE"
      )
    };

    commandHandlers = commands;

    document.querySelectorAll("[data-command]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        const command = button.dataset.command;
        console.log("JARVIS COMMAND:", command);

        if (commands[command]) {
          commands[command]();
        } else {
          respond("Command not recognized, sir.");
        }
      });
    });
  }

  // ==========================================
  // 7. MEDIAPIPE HAND TRACKING
  // ==========================================

  async function initializeHandTracking() {
    if (handLandmarker) return;

    console.log("Loading MediaPipe...");

    const vision = await import(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs"
    );

    const fileset = await vision.FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );

    handLandmarker = await vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        delegate: "CPU"
      },
      runningMode: "VIDEO",
      numHands: 2
    });

    console.log("MediaPipe loaded.");
  }

  // ==========================================
  // 8. CAMERA
  // ==========================================

  async function startCamera() {
    if (cameraActive) {
      console.log("Camera already active.");
      return;
    }

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Camera requires HTTPS and browser support.");
      }

      setText("gestureStatus", "CONNECTING TO CAMERA...");

      cameraStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 }
        }
      });

      video.srcObject = cameraStream;
      await video.play();

      cameraActive = true;
      lastVideoTime = -1;
      resetHandState();

      const placeholder = $("cameraPlaceholder");
      if (placeholder) placeholder.style.display = "none";

      setText("visionIndicator", "ONLINE");
      setText("gestureStatus", "CAMERA ACTIVE - LOADING AI");

      const track = cameraStream.getVideoTracks()[0];
      track.onended = () => {
        console.error("Camera track ended.");
        cameraActive = false;
        detecting = false;
        setText("gestureStatus", "CAMERA DISCONNECTED");
      };

      // Load the AI separately so the camera keeps working if it fails.
      try {
        await initializeHandTracking();

        detecting = true;
        setText("gestureStatus", "HAND TRACKING ACTIVE");
        setText("gestureOutput", "Show your hand to JARVIS.");

        requestAnimationFrame(detectHands);
        speak("Vision system activated, sir.");

      } catch (modelError) {
        console.error("Hand tracking error:", modelError);
        setText("gestureStatus", "CAMERA ONLINE - AI MODEL FAILED");
      }

    } catch (error) {
      console.error("Camera error:", error);
      setText("gestureStatus", "CAMERA ERROR: " + error.message);
    }
  }

  function stopCamera() {
    detecting = false;
    cameraActive = false;

    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
    }

    if (video) video.srcObject = null;

    const placeholder = $("cameraPlaceholder");
    if (placeholder) placeholder.style.display = "grid";

    setText("visionIndicator", "OFFLINE");
    setText("gestureStatus", "CAMERA STANDBY");
    setText("gestureOutput", "No gesture detected");

    resetHandState();
    clearHands();
    lastVideoTime = -1;

    console.log("JARVIS: Camera stopped.");
  }

  // ==========================================
  // 9. GESTURE RECOGNITION
  // ==========================================

  function dist2(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function palmCenter(lm) {
    const ids = [0, 5, 9, 13, 17];
    let x = 0;
    let y = 0;

    ids.forEach((i) => {
      x += lm[i].x;
      y += lm[i].y;
    });

    return { x: x / ids.length, y: y / ids.length };
  }

  // A finger counts as extended when its tip is clearly farther from the
  // wrist than its middle joint. This works at any hand angle.
  function isExtended(lm, tip, pip) {
    return dist2(lm[tip], lm[0]) > dist2(lm[pip], lm[0]) * 1.08;
  }

  function classifyHand(lm) {
    const handSize = dist2(lm[0], lm[9]) || 0.001;
    const pinchRatio = dist2(lm[4], lm[8]) / handSize;

    // Two thresholds stop the pinch from flickering on and off.
    if (pinchActive) {
      if (pinchRatio > 0.38) pinchActive = false;
    } else if (pinchRatio < 0.22) {
      pinchActive = true;
    }

    if (pinchActive) return "PINCH";

    const index = isExtended(lm, 8, 6);
    const middle = isExtended(lm, 12, 10);
    const ring = isExtended(lm, 16, 14);
    const pinky = isExtended(lm, 20, 18);

    const count = [index, middle, ring, pinky].filter(Boolean).length;

    if (count === 4) return "OPEN PALM";
    if (count === 0) return "FIST";
    if (index && middle && !ring && !pinky) return "PEACE";
    if (index && !middle && !ring && !pinky) return "POINT";

    return "HAND DETECTED";
  }

  // A gesture only counts once it has been steady for a few frames.
  function confirmGesture(raw) {
    if (raw === candidateGesture) {
      candidateFrames++;
    } else {
      candidateGesture = raw;
      candidateFrames = 1;
    }

    if (candidateFrames >= STABLE_FRAMES && raw !== confirmedGesture) {
      confirmedGesture = raw;
      return true;
    }

    return false;
  }

  // Averages each landmark with the previous frame to remove jitter.
  function smoothHands(rawHands) {
    const result = rawHands.map((hand, index) => {
      const previous = smoothedHands[index];

      if (!previous || previous.length !== hand.length) {
        return hand.map((p) => ({ x: p.x, y: p.y, z: p.z }));
      }

      return hand.map((p, j) => ({
        x: previous[j].x + (p.x - previous[j].x) * SMOOTHING,
        y: previous[j].y + (p.y - previous[j].y) * SMOOTHING,
        z: previous[j].z + (p.z - previous[j].z) * SMOOTHING
      }));
    });

    smoothedHands = result;
    return result;
  }

  function resetHandState() {
    smoothedHands = [];
    pinchActive = false;
    candidateGesture = "";
    candidateFrames = 0;
    confirmedGesture = "";
    prevPalm = null;
    prevTwoHandDistance = null;
    handControlling = false;
  }

  // ==========================================
  // 10. HAND OVERLAY (skeleton drawn on the video)
  // ==========================================

  function clearHands() {
    if (!handCanvas || !handCtx) return;
    handCtx.clearRect(0, 0, handCanvas.width, handCanvas.height);
  }

  function drawHands(hands) {
    if (!handCanvas || !handCtx || !video) return;

    const cw = handCanvas.clientWidth;
    const ch = handCanvas.clientHeight;

    if (handCanvas.width !== cw || handCanvas.height !== ch) {
      handCanvas.width = cw;
      handCanvas.height = ch;
    }

    handCtx.clearRect(0, 0, cw, ch);

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    // The video uses object-fit: cover, so map points the same way.
    const scale = Math.max(cw / vw, ch / vh);
    const offsetX = (cw - vw * scale) / 2;
    const offsetY = (ch - vh * scale) / 2;

    const toPoint = (p) => ({
      x: p.x * vw * scale + offsetX,
      y: p.y * vh * scale + offsetY
    });

    handCtx.lineWidth = 2;
    handCtx.strokeStyle = "rgba(80, 255, 173, 0.85)";
    handCtx.fillStyle = "#7ceeff";

    hands.forEach((lm) => {
      HAND_CONNECTIONS.forEach((pair) => {
        const a = toPoint(lm[pair[0]]);
        const b = toPoint(lm[pair[1]]);

        handCtx.beginPath();
        handCtx.moveTo(a.x, a.y);
        handCtx.lineTo(b.x, b.y);
        handCtx.stroke();
      });

      lm.forEach((point) => {
        const p = toPoint(point);

        handCtx.beginPath();
        handCtx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        handCtx.fill();
      });
    });
  }

  // ==========================================
  // 11. GESTURE ACTIONS
  // ==========================================

  const GESTURE_HINTS = {
    "OPEN PALM": "OPEN PALM: MOVE YOUR HAND TO SPIN THE EARTH",
    "FIST": "FIST: ROTATION TOGGLED",
    "PINCH": "PINCH: MOVE UP TO ZOOM IN, DOWN TO ZOOM OUT",
    "PEACE": "PEACE SIGN: VIEW RESET",
    "POINT": "POINTING",
    "HAND DETECTED": "HAND DETECTED"
  };

  function processHands(rawHands) {
    const hands = smoothHands(rawHands);
    drawHands(hands);

    // ---- Two hands: spread apart to zoom in, bring together to zoom out
    if (hands.length >= 2) {
      const a = palmCenter(hands[0]);
      const b = palmCenter(hands[1]);
      const distance = Math.hypot(a.x - b.x, a.y - b.y);

      if (prevTwoHandDistance !== null) {
        zoomEarth(-(distance - prevTwoHandDistance) * 5);
      }

      prevTwoHandDistance = distance;
      prevPalm = null;
      candidateGesture = "";
      candidateFrames = 0;
      confirmedGesture = "TWO HANDS";
      handControlling = true;
      focusTarget = null;

      setText("gestureOutput", "TWO HANDS");
      setText("gestureStatus", "SPREAD HANDS TO ZOOM IN, BRING TOGETHER TO ZOOM OUT");
      return;
    }

    prevTwoHandDistance = null;

    // ---- One hand
    const lm = hands[0];
    const raw = classifyHand(lm);
    const changed = confirmGesture(raw);
    const gesture = confirmedGesture;
    const palm = palmCenter(lm);

    handControlling = gesture === "OPEN PALM";

    setText("gestureOutput", gesture || raw);

    if (gesture === "OPEN PALM" && earth) {
      focusTarget = null;

      if (prevPalm) {
        // The video is mirrored, so flip the horizontal direction.
        const dx = -(palm.x - prevPalm.x);
        const dy = palm.y - prevPalm.y;

        earth.rotation.y += dx * 4;
        earth.rotation.x += dy * 4;
        clampRotationX();
      }

    } else if (gesture === "PINCH") {
      if (prevPalm) {
        zoomEarth((palm.y - prevPalm.y) * 5);
      }
    }

    prevPalm = palm;

    if (!changed) return;

    setText("gestureStatus", GESTURE_HINTS[gesture] || gesture);

    const now = Date.now();
    if (now - lastActionTime < ACTION_COOLDOWN_MS) return;

    if (gesture === "FIST") {
      lastActionTime = now;
      toggleRotation();
    } else if (gesture === "PEACE") {
      lastActionTime = now;
      resetEarth();
      respond("View reset, sir.", "VIEW RESET");
    }
  }

  function handleNoHand() {
    resetHandState();
    clearHands();

    setText("gestureOutput", "NO HAND DETECTED");
    setText("gestureStatus", "SEARCHING FOR HAND");
  }

  // ==========================================
  // 12. HAND TRACKING LOOP
  // ==========================================

  function detectHands() {
    if (!detecting || !cameraActive || !handLandmarker) return;

    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;

      try {
        const results = handLandmarker.detectForVideo(video, performance.now());

        if (results.landmarks && results.landmarks.length > 0) {
          processHands(results.landmarks);
        } else {
          handleNoHand();
        }

      } catch (error) {
        console.error("Hand detection error:", error);
      }
    }

    requestAnimationFrame(detectHands);
  }

  // ==========================================
  // 13. VOICE COMMANDS (SPEECH RECOGNITION)
  // ==========================================

  // Order matters: more specific phrases come first.
  const VOICE_RULES = [
    {
      test: /\b(open|go to|show)\b.*\b(settings|home|world)\b/,
      run: (text) => {
        const target = /settings/.test(text) ? "settings" : /world/.test(text) ? "world" : "home";
        showView(target);
        respond("Opening " + target + ", sir.");
      }
    },
    {
      test: /\b(speak|talk|reply|respond|answer|switch|change|go)\b.*\b(tamil|thamizh|english)\b|\b(tamil|english) (mode|language)\b/,
      run: (text) => {
        if (/tamil|thamizh/.test(text)) {
          switchLanguage("ta");
        } else {
          switchLanguage("en");
        }
      }
    },
    {
      test: /(stop|turn off|deactivate|close|disable).*(camera|vision)/,
      run: () => {
        stopCamera();
        respond("Vision system deactivated, sir.", "VISION OFFLINE");
      }
    },
    {
      test: /(start|turn on|activate|open|enable).*(camera|vision)/,
      run: () => {
        respond("Activating vision system, sir.", "VISION STARTING");
        startCamera();
      }
    },
    {
      test: /what.*time|the time|current time/,
      run: () => {
        const time = new Date().toLocaleTimeString("en-IN", {
          hour: "numeric",
          minute: "2-digit"
        });
        respond("The time is " + time + ", sir.");
      }
    },
    {
      test: /weather|temperature|forecast|how hot|how cold/,
      run: (text) => {
        let place = (text.match(/\b(?:in|for|at|of)\s+(.+)$/) || [])[1] || "";

        place = place
          .replace(/\b(today|now|right now|please|like|currently|tonight|tomorrow)\b/g, "")
          .replace(/\s+/g, " ")
          .trim();

        if (!place && selectedCity) {
          respond(weatherReply(selectedCity), "WEATHER REPORT");
          return;
        }

        if (!place) {
          respond("Which city, sir? Say, weather in Tokyo.", "WEATHER STANDBY");
          return;
        }

        lookupWeather(place);
      }
    },
    {
      test: /night|shading|terminator|daylight|day and night/,
      run: (text) => {
        const wantOff = /\b(hide|off|remove|disable)\b/.test(text);
        const wantOn = /\b(show|on|enable)\b/.test(text);

        setNight(wantOff ? false : wantOn ? true : !nightVisible);

        respond(
          nightVisible ? "Night shading is on, sir." : "Night shading is off, sir.",
          "DAY AND NIGHT"
        );
      }
    },
    {
      test: /\bsun\b|sunrise|sunset/,
      run: () => respond(sunReport(), "SUN POSITION")
    },
    {
      test: /theme|appearance|change the look|change the design/,
      run: () => {
        const label = cycleTheme();
        respond("Theme changed to " + label + ", sir.", "THEME: " + label.toUpperCase());
      }
    },
    {
      test: /zoom in|come closer|closer/,
      run: () => {
        zoomEarth(-0.4);
        respond("Zooming in, sir.");
      }
    },
    {
      test: /zoom out|further|farther|back off/,
      run: () => {
        zoomEarth(0.4);
        respond("Zooming out, sir.");
      }
    },
    {
      test: /reset/,
      run: () => {
        resetEarth();
        respond("View reset, sir.", "VIEW RESET");
      }
    },
    {
      test: /resume|start rotat|auto rotat|spin|rotate/,
      run: () => commandHandlers.earth && commandHandlers.earth()
    },
    {
      test: /standby|stand by|pause|freeze|stop/,
      run: () => commandHandlers.standby && commandHandlers.standby()
    },
    {
      test: /earth|globe|global|world|planet/,
      run: () => commandHandlers.earth && commandHandlers.earth()
    },
    {
      test: /diagnos|scan/,
      run: () => commandHandlers.scan && commandHandlers.scan()
    },
    {
      test: /status|how are you|are you online|report/,
      run: () => commandHandlers.status && commandHandlers.status()
    },
    {
      test: /reactor|arc/,
      run: () => commandHandlers.reactor && commandHandlers.reactor()
    },
    {
      test: /help|commands|what can you do/,
      run: () => commandHandlers.help && commandHandlers.help()
    }
  ];

  function switchLanguage(code) {
    setLanguage(code);

    if (code === "ta") {
      respond("சரி, இனி தமிழில் பேசுகிறேன்.", "LANGUAGE: TAMIL");
    } else {
      respond("Switching to English, sir.", "LANGUAGE: ENGLISH");
    }
  }

  // Tamil script cannot be matched by the English command rules,
  // so Tamil sentences go straight to the AI.
  function handleTamilInput(rawText) {
    const text = rawText.replace(wakeWordRegex("gi"), "").trim();

    if (/ஆங்கில/.test(text)) {
      switchLanguage("en");
      return;
    }

    if (!hasBrain()) {
      respond("தமிழில் பதிலளிக்க AI விசை தேவை. அமைப்புகளில் Gemini விசையைச் சேர்க்கவும்.", "AI NOT CONNECTED");
      return;
    }

    askBrain(text);
  }

  function handleVoiceCommand(rawText) {
    if (/[\u0B80-\u0BFF]/.test(rawText)) {
      handleTamilInput(rawText);
      return;
    }

    const text = rawText
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(wakeWordRegex("g"), "")
      .replace(/[^a-z0-9\s]/g, "")
      .trim();

    console.log("JARVIS VOICE:", text);

    if (!text) {
      respond("Yes, sir?");
      return;
    }

    for (const rule of VOICE_RULES) {
      // Short phrases run the quick local commands. Longer sentences go to the AI.
      const longSentence = text.split(/\s+/).length > 8;

      if (rule.test.test(text) && !(hasBrain() && longSentence)) {
        rule.run(text);
        return;
      }
    }

    if (hasBrain()) {
      askBrain(rawText.replace(wakeWordRegex("gi"), "").trim());
      return;
    }

    respond(
      "I did not understand \"" + text + "\", sir. Say help for commands, or add an API key in System Settings so I can answer anything."
    );
  }

  function updateListenButton(isOn) {
    const button = $("voiceListen");
    if (!button) return;

    button.classList.toggle("listening", isOn);

    if (button.dataset.iconOnly) {
      button.textContent = isOn ? "⏹" : "🎙";
      button.setAttribute("aria-label", isOn ? "Stop listening" : "Start listening");
    } else {
      button.textContent = isOn ? "⏹ STOP LISTENING" : "🎙 START LISTENING";
    }
  }

  function initializeVoiceCommands() {
    const button = $("voiceListen");
    if (!button) return;

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      button.disabled = true;
      button.textContent = button.dataset.iconOnly ? "🚫" : "🎙 NOT SUPPORTED";
      button.setAttribute("aria-label", "Voice commands not supported on this browser");
      setText("voiceHeard", "VOICE COMMANDS NEED CHROME, EDGE OR SAFARI");
      return;
    }

    recognition = new SpeechRecognition();
    recognition.lang = (LANGUAGES[settings.language] || LANGUAGES.en).speech;
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      updateListenButton(true);
      setText("voiceHeard", "LISTENING... SAY A COMMAND");
    };

    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (!event.results[i].isFinal) continue;

        const speaking =
          window.speechSynthesis && window.speechSynthesis.speaking;

        if (speaking || Date.now() < ignoreUntil) continue;

        const transcript = event.results[i][0].transcript.trim();

        setText("voiceHeard", "HEARD: \"" + transcript.toUpperCase() + "\"");
        handleVoiceCommand(transcript);
      }
    };

    recognition.onerror = (event) => {
      console.warn("Speech recognition error:", event.error);

      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        wantListening = false;
        updateListenButton(false);
        setText("voiceHeard", "MICROPHONE BLOCKED - ALLOW ACCESS AND RETRY");
      } else if (event.error === "network") {
        setText("voiceHeard", "NETWORK ERROR - SPEECH SERVICE UNREACHABLE");
      }
      // "no-speech" and "aborted" are normal; onend restarts listening.
    };

    recognition.onend = () => {
      if (wantListening) {
        // Browsers stop recognition after silence; restart it.
        setTimeout(() => {
          try { recognition.start(); } catch (error) {}
        }, 300);
      } else {
        updateListenButton(false);
        setText("voiceHeard", "VOICE COMMANDS OFF");
      }
    };

    button.addEventListener("click", () => {
      if (wantListening) {
        wantListening = false;
        recognition.stop();
      } else {
        wantListening = true;
        try {
          recognition.start();
        } catch (error) {
          console.warn("Recognition start failed:", error);
        }
      }
    });
  }

  // ==========================================
  // 14. STARTUP
  // ==========================================

  function initializeCameraButtons() {
    video = $("cameraFeed");
    handCanvas = $("handCanvas");
    handCtx = handCanvas ? handCanvas.getContext("2d") : null;

    const startButton = $("startCamera");
    const stopButton = $("stopCamera");

    if (startButton) startButton.addEventListener("click", startCamera);
    if (stopButton) stopButton.addEventListener("click", stopCamera);
  }

  const startupErrors = [];

  // One broken module must not stop the others from starting.
  function safeInit(name, fn) {
    try {
      fn();
    } catch (error) {
      console.error("JARVIS " + name + " failed:", error);
      startupErrors.push(name + ": " + (error && error.message ? error.message : error));
    }
  }

  function startJarvis() {
    safeInit("tabs", initializeTabs);
    safeInit("install", initializeInstall);
    safeInit("settings", initializeSettings);
    safeInit("ask box", initializeAsk);
    safeInit("clock", initializeClock);
    safeInit("voice", initializeVoice);
    safeInit("commands", initializeCommands);
    safeInit("camera buttons", initializeCameraButtons);
    safeInit("voice commands", initializeVoiceCommands);
    safeInit("earth", initializeEarth);
    safeInit("theme", () => applyTheme(settings.theme));
    safeInit("sun", initializeSun);
    safeInit("weather", initializeWeather);

    window.__jarvisReady = true;

    if (startupErrors.length) {
      setText("output", "STARTUP ERRORS - " + startupErrors.join(" | "));
    } else {
      console.log("JARVIS 2.0 online.");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startJarvis);
  } else {
    startJarvis();
  }

})();

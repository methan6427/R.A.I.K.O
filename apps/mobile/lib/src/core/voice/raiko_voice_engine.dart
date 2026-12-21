import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

import '../network/command_words.dart';
import '../network/plain_errors.dart';
import '../network/raiko_backend_models.dart';
import '../network/raiko_ws_client.dart';
import '../remote/anydesk_integration.dart';
import '../settings/raiko_settings_store.dart';
import 'raiko_intent_parser.dart';
import 'raiko_speech_to_text.dart';
import 'raiko_wake_word_detector.dart';
import 'voice_models.dart';

/// Set to true to skip sending commands to the PC agent (TTS-only test mode).
const bool kVoiceDryRun = false;

class RaikoVoiceEngine extends ChangeNotifier {
  final RaikoWsClient client;
  final RaikoSettingsStore settings;

  late RaikoWakeWordDetector _wakeWordDetector;
  late RaikoSpeechToText _stt;
  late RaikoIntentParser _intentParser;
  late AudioPlayer _audioPlayer;
  late HttpClient _httpClient;
  late AnyDeskIntegration _anydesk;

  RaikoVoiceState _state = RaikoVoiceState.idle;
  String? _lastError;
  bool _initialized = false;

  // UI display state
  String? _transcribedText;
  RaikoIntent? _parsedIntent;
  String? _responseText;

  /// Asks the person before a command runs: a question and what it means for
  /// them. Without a way to ask, commands that need an answer do not run.
  final Future<bool> Function(String question, String detail)? confirm;

  RaikoVoiceEngine({
    required this.client,
    required this.settings,
    this.confirm,
  });

  RaikoVoiceState get state => _state;
  String? get lastError => _lastError;
  bool get isInitialized => _initialized;
  String? get transcribedText => _transcribedText;
  RaikoIntent? get parsedIntent => _parsedIntent;
  String? get responseText => _responseText;

  Future<void> initialize({String? porcupineAccessKey}) async {
    try {
      _wakeWordDetector = RaikoWakeWordDetector();
      _stt = RaikoSpeechToText();
      _intentParser = RaikoIntentParser();
      _audioPlayer = AudioPlayer();
      _httpClient = HttpClient();
      _anydesk = AnyDeskIntegration();

      if (kDebugMode) {
        _audioPlayer.onPlayerStateChanged.listen(
          (s) => print('[TTS] player state: $s'),
        );
        _audioPlayer.onLog.listen((msg) => print('[TTS] player log: $msg'));
      }

      if (porcupineAccessKey != null && porcupineAccessKey.isNotEmpty) {
        await _wakeWordDetector.initialize(porcupineAccessKey);
      }
      _intentParser.initialize(client.server, client.readSession);

      _initialized = true;
      _state = RaikoVoiceState.idle;
      _lastError = null;
      notifyListeners();
    } catch (e) {
      _lastError = _voiceNotReady;
      _state = RaikoVoiceState.error;
      notifyListeners();
      rethrow;
    }
  }

  static const _noAnyDesk =
      "Couldn't open AnyDesk. Install it on this phone first.";
  static const _noMicrophone =
      "RAIKO can't use the microphone. Allow it in the phone's settings, or "
      'type what to do.';
  static const _voiceNotReady = "Voice isn't ready on this phone.";

  /// Open remote desktop via AnyDesk
  Future<void> openRemoteDesktop() async {
    if (!_initialized) {
      _setError(_voiceNotReady);
      return;
    }
    await _openRemoteDesktop();
  }

  /// Process a text command directly (for testing without speech)
  Future<void> processTextCommand(String text) async {
    if (!_initialized) {
      _setError(_voiceNotReady);
      return;
    }

    try {
      await _processTranscribedText(text);
    } catch (e) {
      _setError(plainError(e));
    }
  }

  /// Activate voice assistant (manual tap or wake word detected)
  Future<void> activate() async {
    if (!_initialized) {
      _setError(_voiceNotReady);
      return;
    }

    try {
      // Asks for the microphone the first time, not when the app opens.
      await _stt.initialize();
    } catch (_) {
      _setError(_noMicrophone);
      return;
    }

    try {
      _setState(RaikoVoiceState.listening);

      // Record audio
      final transcribedText = await _stt.transcribe();
      if (transcribedText.isEmpty) {
        _setError("I didn't hear anything. Try again.");
        return;
      }

      await _processTranscribedText(transcribedText);
    } catch (e) {
      _setError(plainError(e));
    }
  }

  Future<void> _processTranscribedText(String transcribedText) async {
    try {
      _transcribedText = transcribedText;
      notifyListeners();

      _setState(RaikoVoiceState.processing);

      // Parse intent
      final intent = await _intentParser.parse(
        transcribedText,
        client.agents.map((a) => a.name).toList(),
        client.deviceName,
      );

      _parsedIntent = intent;
      notifyListeners();

      // Handle special commands
      if (intent.command == 'set_name') {
        await settings.saveDeviceName(intent.targetAgent);
        client.updateDeviceName(intent.targetAgent);
        _playResponse('Name updated to ${intent.targetAgent}');
        _setState(RaikoVoiceState.idle);
        return;
      }

      if (intent.command == 'ask_clarification') {
        _playResponse(
          'Could you please repeat that? I didn\'t quite understand.',
        );
        _setState(RaikoVoiceState.idle);
        return;
      }

      if (intent.command == 'open_remote_desktop') {
        await _openRemoteDesktop();
        return;
      }

      final named = _namedPcs(intent.targetAgent, transcribedText);
      if (named.isEmpty) {
        await _playResponse(
          client.agents.isEmpty
              ? 'Add a PC first.'
              : "I couldn't find ${intent.targetAgent}. Which PC did you mean?",
        );
        return;
      }
      final targets = named.where((pc) => pc.isOn).toList();
      if (targets.isEmpty) {
        final names = joinNames(named.map((pc) => pc.name).toList());
        await _playResponse(
          named.length == 1 ? '$names is off.' : '$names are off.',
        );
        return;
      }

      final names = joinNames(targets.map((pc) => pc.name).toList());
      final closing = closesEverything(intent.command);
      if (closing || settings.confirmEveryVoiceCommand) {
        _setState(RaikoVoiceState.confirming);
        final agreed =
            await confirm?.call(
              '${commandName(intent.command)}: $names?',
              closing ? unsavedWorkWarning : 'You said: "$transcribedText"',
            ) ??
            false;
        if (!agreed) {
          _setState(RaikoVoiceState.idle);
          return;
        }
      }

      _setState(RaikoVoiceState.executing);
      if (kVoiceDryRun) {
        if (kDebugMode) {
          print('[DRY RUN] Skipping command "${intent.command}" on $names');
        }
      } else {
        for (final pc in targets) {
          if (!client.sendCommand(intent.command, agentId: pc.id)) {
            _setError(unreachableServer);
            return;
          }
        }
      }

      // Whether it worked is shown when the PC answers.
      await _playResponse(commandStarted(intent.command, names));
    } catch (e) {
      _setError(plainError(e));
    }
  }

  /// The PCs meant by [target]. "Lock the PC" names none, and means the one
  /// chosen in the app, not every PC of the account.
  List<RaikoAgentInfo> _namedPcs(String target, String said) {
    if (target != 'all') {
      return client.agents
          .where((a) => a.name.toLowerCase().contains(target.toLowerCase()))
          .toList();
    }
    if (RegExp(
      r'\b(all|every|everything|both)\b',
      caseSensitive: false,
    ).hasMatch(said)) {
      return client.agents;
    }
    final selected = client.selectedAgent;
    return selected == null ? const [] : [selected];
  }

  Future<void> _openRemoteDesktop() async {
    try {
      _setState(RaikoVoiceState.executing);

      final launched = await _anydesk.launch();
      if (launched) {
        _setState(RaikoVoiceState.speaking);
        await _playResponse('Opening AnyDesk for remote desktop access.');
        _setState(RaikoVoiceState.idle);
      } else {
        _setError(_noAnyDesk);
      }
    } catch (e) {
      _setError(_noAnyDesk);
    }
  }

  Future<void> _playResponse(String text) async {
    try {
      _responseText = text;
      _setState(RaikoVoiceState.speaking);
      notifyListeners();

      if (kDebugMode) {
        print('[TTS] Fetching audio for: "$text"');
      }

      final audioPath = await _fetchAudioFromBackend(text);
      if (audioPath == null) {
        if (kDebugMode) {
          print('[TTS] No audio returned (fetch failed) - skipping playback');
        }
        await Future.delayed(const Duration(seconds: 1));
        _setState(RaikoVoiceState.idle);
        return;
      }

      if (kDebugMode) {
        final file = File(audioPath);
        final size = await file.exists() ? await file.length() : -1;
        print('[TTS] Got audio file: $audioPath (${size} bytes) — playing');
      }

      await _audioPlayer.play(DeviceFileSource(audioPath));
      // Don't hang in "speaking" if onPlayerComplete never fires (corrupt file, codec error)
      try {
        await _audioPlayer.onPlayerComplete.first.timeout(
          const Duration(seconds: 15),
        );
        if (kDebugMode) print('[TTS] Playback complete');
      } on TimeoutException {
        if (kDebugMode) {
          print('[TTS] Playback completion timeout (15s) — forcing idle');
        }
        await _audioPlayer.stop();
      }
      _setState(RaikoVoiceState.idle);
    } catch (e) {
      if (kDebugMode) {
        print('[TTS] Playback error: $e');
      }
      _setState(RaikoVoiceState.idle);
    }
  }

  Future<String?> _fetchAudioFromBackend(String text) async {
    try {
      final uri = Uri.parse('${client.server.serverUrl}/api/tts');
      final request = await _httpClient.postUrl(uri);
      request.headers.set('Content-Type', 'application/json');
      final session = await client.readSession();
      if (session != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $session');
      }

      final body = jsonEncode({
        'text': text,
        'voice': 'en_US-ryan-high',
        'speed': 1.0,
      });
      request.contentLength = body.length;
      request.write(body);

      final response = await request.close().timeout(
        const Duration(seconds: 30),
      );

      if (kDebugMode) {
        final ct = response.headers.value('content-type') ?? '<none>';
        final cl = response.headers.value('content-length') ?? '<unknown>';
        print(
          '[TTS] HTTP ${response.statusCode}  content-type=$ct  content-length=$cl',
        );
      }

      if (response.statusCode >= 200 && response.statusCode < 400) {
        final audioBytes = await response.expand((chunk) => chunk).toList();
        if (audioBytes.isEmpty) {
          if (kDebugMode) print('[TTS] Response body was empty');
          return null;
        }

        if (kDebugMode) {
          final head = audioBytes.take(8).toList();
          final hex = head
              .map((b) => b.toRadixString(16).padLeft(2, '0'))
              .join(' ');
          final ascii = String.fromCharCodes(
            head.map((b) => (b >= 32 && b < 127) ? b : 0x2E),
          );
          final isRiff =
              audioBytes.length >= 4 &&
              audioBytes[0] == 0x52 &&
              audioBytes[1] == 0x49 &&
              audioBytes[2] == 0x46 &&
              audioBytes[3] == 0x46;
          print('[TTS] First bytes: $hex  ascii="$ascii"  isWAV=$isRiff');
          if (!isRiff) {
            final preview = String.fromCharCodes(
              audioBytes.take(200),
            ).replaceAll('\n', ' ').replaceAll('\r', '');
            print('[TTS] NOT a WAV. Preview: $preview');
          }
        }

        final dir = await getTemporaryDirectory();
        final file = File(
          '${dir.path}/raiko-audio-${DateTime.now().millisecondsSinceEpoch}.wav',
        );
        await file.writeAsBytes(audioBytes);
        return file.path;
      } else {
        final errorBody = await response.transform(utf8.decoder).join();
        if (kDebugMode) {
          print('[TTS] ERROR HTTP ${response.statusCode}: $errorBody');
        }
        throw Exception('TTS failed: HTTP ${response.statusCode}\n$errorBody');
      }
    } catch (e) {
      if (kDebugMode) {
        print('TTS fetch error: $e');
      }
      return null;
    }
  }

  void _setState(RaikoVoiceState newState) {
    _state = newState;
    _lastError = null;

    // Clear display state when returning to idle
    if (newState == RaikoVoiceState.idle) {
      _transcribedText = null;
      _parsedIntent = null;
      _responseText = null;
    }

    notifyListeners();
  }

  void _setError(String error) {
    _state = RaikoVoiceState.error;
    _lastError = error;
    notifyListeners();
  }

  @override
  Future<void> dispose() async {
    await _wakeWordDetector.dispose();
    await _stt.dispose();
    await _intentParser.dispose();
    await _audioPlayer.dispose();
    super.dispose();
  }
}

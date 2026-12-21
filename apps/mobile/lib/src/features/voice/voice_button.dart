import 'dart:async';

import 'package:flutter/material.dart';
import 'package:raiko_client/raiko_client.dart';
import 'package:raiko_ui/raiko_ui.dart';

import '../../core/voice/raiko_voice_engine.dart';
import '../../core/voice/voice_models.dart';
import 'voice_relay_modal.dart';

/// The round button that listens and then does what was said.
class VoiceButton extends StatefulWidget {
  const VoiceButton({super.key, required this.client, required this.settings});

  final RaikoWsClient client;
  final RaikoSettingsStore settings;

  @override
  State<VoiceButton> createState() => _VoiceButtonState();
}

class _VoiceButtonState extends State<VoiceButton> {
  late final RaikoVoiceEngine _engine;

  @override
  void initState() {
    super.initState();
    _engine = RaikoVoiceEngine(
      client: widget.client,
      settings: widget.settings,
      confirm: (question, detail) async =>
          mounted &&
          await askFirst(
            context,
            question: question,
            detail: detail,
            action: 'Yes',
          ),
    )..addListener(_onChanged);
    unawaited(_initialize());
  }

  Future<void> _initialize() async {
    try {
      await _engine.initialize(
        porcupineAccessKey: widget.settings.porcupineAccessKey,
      );
    } catch (_) {
      // The button stays off; the rest of the app works.
    }
    _onChanged();
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _engine.removeListener(_onChanged);
    _engine.dispose();
    super.dispose();
  }

  void _listen() {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) =>
          VoiceRelayModal(voiceEngine: _engine, client: widget.client),
    );
  }

  @override
  Widget build(BuildContext context) {
    final ready = widget.client.isConnected && _engine.isInitialized;
    return SizedBox(
      width: 72,
      height: 72,
      child: RaikoVoiceOrb(
        label: 'AI',
        size: 72,
        isActive: ready,
        // What went wrong is said in the voice window, not on the button.
        voiceState: _engine.state == RaikoVoiceState.error
            ? RaikoVoiceState.idle
            : _engine.state,
        tooltip: 'Tell your PC what to do',
        onPressed: ready ? _listen : null,
      ),
    );
  }
}

/// The voice part of Settings.
class VoiceSettingTile extends StatefulWidget {
  const VoiceSettingTile({super.key, required this.settings});

  final RaikoSettingsStore settings;

  @override
  State<VoiceSettingTile> createState() => _VoiceSettingTileState();
}

class _VoiceSettingTileState extends State<VoiceSettingTile> {
  late bool _askEveryTime = widget.settings.confirmEveryVoiceCommand;

  @override
  Widget build(BuildContext context) {
    return SwitchListTile(
      contentPadding: EdgeInsets.zero,
      title: const Text('Ask before every voice command'),
      subtitle: const Text('Restart and shut down always ask.'),
      value: _askEveryTime,
      onChanged: (value) {
        setState(() => _askEveryTime = value);
        widget.settings.saveConfirmEveryVoiceCommand(value);
      },
    );
  }
}

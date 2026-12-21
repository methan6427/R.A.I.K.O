import 'package:flutter/material.dart';
import 'package:raiko_ui/raiko_ui.dart';
import 'package:shared_theme/shared_theme.dart';

import '../../../core/settings/raiko_settings_store.dart';
import 'helpers.dart';

class SettingsTab extends StatefulWidget {
  const SettingsTab({
    super.key,
    required this.settings,
    required this.phoneName,
    required this.onRenamePhone,
    this.email,
    this.onSignOut,
  });

  final RaikoSettingsStore settings;
  final String phoneName;
  final ValueChanged<String> onRenamePhone;

  /// The signed-in account's.
  final String? email;
  final VoidCallback? onSignOut;

  @override
  State<SettingsTab> createState() => _SettingsTabState();
}

class _SettingsTabState extends State<SettingsTab> {
  late bool _askEveryTime = widget.settings.confirmEveryVoiceCommand;

  Future<void> _signOut() async {
    final agreed = await askFirst(
      context,
      question: 'Sign out?',
      detail: 'Your PCs stay on your account.',
      action: 'Sign out',
    );
    if (agreed) widget.onSignOut?.call();
  }

  Future<void> _rename() async {
    final name = await showDialog<String>(
      context: context,
      builder: (_) => _RenameDialog(widget.phoneName),
    );
    if (name != null && name.trim().isNotEmpty) widget.onRenamePhone(name);
  }

  @override
  Widget build(BuildContext context) {
    final muted = Theme.of(
      context,
    ).textTheme.bodySmall?.copyWith(color: RaikoColors.textMuted);

    return ListView(
      physics: const BouncingScrollPhysics(),
      children: [
        const RaikoHeader(
          title: 'Settings',
          subtitle: 'Your account and this phone.',
        ),
        const SizedBox(height: 20),
        RaikoCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Signed in as', style: muted),
              const SizedBox(height: 4),
              Text(
                widget.email ?? 'Your account',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 16),
              RaikoButton(
                label: 'Sign out',
                icon: Icons.logout_rounded,
                isSecondary: true,
                onPressed: widget.onSignOut == null ? null : _signOut,
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        RaikoCard(
          child: Column(
            children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text("This phone's name"),
                subtitle: Text(widget.phoneName, style: muted),
                trailing: const Icon(Icons.edit_rounded, size: 20),
                onTap: _rename,
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Ask before every voice command'),
                subtitle: Text(
                  'Restart and shut down always ask.',
                  style: muted,
                ),
                value: _askEveryTime,
                onChanged: (value) {
                  setState(() => _askEveryTime = value);
                  widget.settings.saveConfirmEveryVoiceCommand(value);
                },
              ),
            ],
          ),
        ),
        const SizedBox(height: 100),
      ],
    );
  }
}

class _RenameDialog extends StatefulWidget {
  const _RenameDialog(this.name);

  final String name;

  @override
  State<_RenameDialog> createState() => _RenameDialogState();
}

class _RenameDialogState extends State<_RenameDialog> {
  late final _name = TextEditingController(text: widget.name);

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: RaikoColors.backgroundRaised,
      title: const Text("This phone's name"),
      content: TextField(
        controller: _name,
        autofocus: true,
        onSubmitted: (value) => Navigator.pop(context, value),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(context, _name.text),
          child: const Text('Save'),
        ),
      ],
    );
  }
}

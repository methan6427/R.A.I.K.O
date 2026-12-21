import 'package:flutter/material.dart';
import 'package:raiko_ui/raiko_ui.dart';
import 'package:shared_theme/shared_theme.dart';

import 'helpers.dart';

class SettingsTab extends StatefulWidget {
  const SettingsTab({
    super.key,
    required this.deviceName,
    required this.onRenameDevice,
    this.tiles = const [],
    this.email,
    this.onSignOut,
  });

  final String deviceName;
  final ValueChanged<String> onRenameDevice;

  /// Settings that only this app has.
  final List<Widget> tiles;

  /// The signed-in account's.
  final String? email;
  final VoidCallback? onSignOut;

  @override
  State<SettingsTab> createState() => _SettingsTabState();
}

class _SettingsTabState extends State<SettingsTab> {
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
      builder: (_) => _RenameDialog(widget.deviceName),
    );
    if (name != null && name.trim().isNotEmpty) widget.onRenameDevice(name);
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
          subtitle: 'Your account and this device.',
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
                title: const Text("This device's name"),
                subtitle: Text(widget.deviceName, style: muted),
                trailing: const Icon(Icons.edit_rounded, size: 20),
                onTap: _rename,
              ),
              ...widget.tiles,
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
      title: const Text("This device's name"),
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

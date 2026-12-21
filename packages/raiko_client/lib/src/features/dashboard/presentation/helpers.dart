import 'package:flutter/material.dart';
import 'package:raiko_ui/raiko_ui.dart';
import 'package:shared_theme/shared_theme.dart';

/// "14:32" today, "Dec 3, 14:32" before; empty when there is no time.
String formatTimestamp(String value, {DateTime? now}) {
  final time = DateTime.tryParse(value)?.toLocal();
  if (time == null) return '';
  final today = now ?? DateTime.now();
  final clock =
      '${time.hour.toString().padLeft(2, '0')}:'
      '${time.minute.toString().padLeft(2, '0')}';
  if (time.year == today.year &&
      time.month == today.month &&
      time.day == today.day) {
    return clock;
  }
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', //
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return '${months[time.month - 1]} ${time.day}, $clock';
}

String formatTimeAgo(String value) {
  final time = DateTime.tryParse(value);
  if (time == null) return '';
  final diff = DateTime.now().difference(time);
  if (diff.inMinutes < 1) return 'just now';
  if (diff.inHours < 1) return '${diff.inMinutes} min ago';
  if (diff.inDays < 1) return '${diff.inHours} h ago';
  return diff.inDays == 1 ? 'yesterday' : '${diff.inDays} days ago';
}

String platformName(String platform) => switch (platform.toLowerCase()) {
  'windows' || 'win32' => 'Windows',
  'linux' => 'Linux',
  'macos' || 'darwin' => 'Mac',
  _ => 'PC',
};

/// Asks before something that can't be undone. False when dismissed.
Future<bool> askFirst(
  BuildContext context, {
  required String question,
  required String detail,
  required String action,
}) async {
  final agreed = await showDialog<bool>(
    context: context,
    builder: (dialog) => AlertDialog(
      backgroundColor: RaikoColors.backgroundRaised,
      title: Text(question),
      content: Text(detail),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(dialog, false),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(dialog, true),
          child: Text(
            action,
            style: const TextStyle(color: RaikoColors.danger),
          ),
        ),
      ],
    ),
  );
  return agreed ?? false;
}

IconData addPcIcon({required bool canScan}) =>
    canScan ? Icons.qr_code_scanner_rounded : Icons.add_rounded;

/// What to do when the account has no PC yet.
class AddFirstPcCard extends StatelessWidget {
  const AddFirstPcCard({
    super.key,
    required this.canScan,
    required this.onAddPc,
  });

  final bool canScan;
  final VoidCallback? onAddPc;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return RaikoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Add your first PC',
            style: text.titleLarge?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 16),
          const _Step(1, 'Open RAIKO on the PC. It shows a code.'),
          _Step(
            2,
            canScan
                ? 'Scan the code with this phone.'
                : 'Press Add a PC here and type the code.',
          ),
          const _Step(3, 'Control the PC from here.'),
          const SizedBox(height: 8),
          RaikoButton(
            label: 'Add a PC',
            icon: addPcIcon(canScan: canScan),
            onPressed: onAddPc,
          ),
        ],
      ),
    );
  }
}

class _Step extends StatelessWidget {
  const _Step(this.number, this.text);

  final int number;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 28,
            child: Text(
              '$number.',
              style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                color: RaikoColors.accentStrong,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          Expanded(
            child: Text(text, style: Theme.of(context).textTheme.bodyLarge),
          ),
        ],
      ),
    );
  }
}

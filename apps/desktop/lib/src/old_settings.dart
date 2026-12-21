import 'dart:io';

/// Versions before 0.4.0 kept a shared token, unencrypted, in
/// `RAIKO Desktop\settings.json`. Nothing uses it now.
void removeOldSettings(String? appData) {
  if (appData == null) return;
  final folder = Directory('$appData/RAIKO Desktop');
  try {
    final file = File('${folder.path}/settings.json');
    if (file.existsSync()) file.deleteSync();
    if (folder.existsSync() && folder.listSync().isEmpty) folder.deleteSync();
  } on FileSystemException {
    // Still in use, or not ours to delete; it is tried again next time.
  }
}

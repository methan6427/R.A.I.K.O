/// Commands and their results in words for the person using the app.
library;

/// The commands with a button, in the order they are shown.
const List<String> pcCommands = ['lock', 'sleep', 'restart', 'shutdown'];

String commandName(String action) => switch (action) {
  'lock' => 'Lock',
  'sleep' => 'Sleep',
  'restart' => 'Restart',
  'shutdown' => 'Shut down',
  'wake_up' => 'Turn on',
  'open_remote_desktop' => 'Remote desktop',
  _ => action.replaceAll('_', ' '),
};

/// These close everything on the PC, so they are never run without asking.
bool closesEverything(String action) =>
    action == 'restart' || action == 'shutdown';

const unsavedWorkWarning = 'Work that is not saved on it will be lost.';

/// "Locking Desk PC."
String commandStarted(String action, String pc) => switch (action) {
  'lock' => 'Locking $pc.',
  'sleep' => 'Putting $pc to sleep.',
  'restart' => 'Restarting $pc.',
  'shutdown' => 'Shutting down $pc.',
  'wake_up' => 'Turning on $pc.',
  _ => '${commandName(action)}: $pc.',
};

String commandSucceeded(String action, String pc) => switch (action) {
  'lock' => '$pc is locked.',
  'sleep' => '$pc is going to sleep.',
  'restart' => '$pc is restarting.',
  'shutdown' => '$pc is shutting down.',
  'wake_up' => '$pc is turning on.',
  _ => '${commandName(action)} worked on $pc.',
};

/// [reason] is what the PC or the server said, when it said anything.
String commandFailed(String action, String pc, String? reason) {
  final what = switch (action) {
    'lock' => "Couldn't lock $pc.",
    'sleep' => "Couldn't put $pc to sleep.",
    'restart' => "Couldn't restart $pc.",
    'shutdown' => "Couldn't shut down $pc.",
    'wake_up' => "Couldn't turn on $pc.",
    _ => "${commandName(action)} didn't work on $pc.",
  };
  final detail = reason?.trim() ?? '';
  return detail.isEmpty ? what : '$what $detail';
}

/// "Desk PC", "Desk PC and Laptop", "Desk PC, Laptop and TV PC".
String joinNames(List<String> names) {
  if (names.length < 2) return names.join();
  return '${names.sublist(0, names.length - 1).join(', ')} and ${names.last}';
}

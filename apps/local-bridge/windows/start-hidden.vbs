Set shell = CreateObject("WScript.Shell")
projectRoot = CreateObject("Scripting.FileSystemObject").GetParentFolderName(CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName))
shell.CurrentDirectory = projectRoot
shell.Run "cmd.exe /d /c ""start /min """""""" cmd.exe /d /c node src/index.js""", 0, false

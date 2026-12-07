; Isolate uninstaller bookkeeping from the official protocol and global CLI.
!define DSH_COMMAND_OWNER_KEY "Software\PersonalAIDesktop\Command"
!define DSH_PROTOCOL_KEY "Software\Classes\personal-ai-desktop"
!define DSH_COMMAND_MUTEX "personal-ai-desktop"
!include "${__FILEDIR__}\installer.nsh"

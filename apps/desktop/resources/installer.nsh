# Atualizacao por cima de versoes com desinstalador quebrado (<= 1.0.9).
#
# Os instaladores ate a 1.0.9 foram gerados no Linux com o extrator nativo do
# electron-builder, que montava o desinstalador sem o CRC final do NSIS. Na
# loja, desinstalar dava "NSIS Error: Installer integrity check has failed" e
# instalar por cima travava em "Nao e possivel fechar o SuperMarket" — nao era
# processo aberto: era o instalador novo tentando executar o desinstalador
# antigo quebrado, repetindo 5 vezes e desistindo com a mensagem errada.
#
# Correcao em duas frentes:
# 1. customInit: se a versao instalada for anterior a 1.0.10 (primeira com
#    desinstalador integro), apaga o desinstalador quebrado antes da secao de
#    instalacao. Sem o arquivo, o uninstallOldVersion do electron-builder
#    desiste em silencio e a instalacao segue por cima, sobrescrevendo os
#    arquivos e regravando atalhos/registro. Apagar nao perde nada: o arquivo
#    ja nao funcionava. Se a pessoa cancelar a instalacao depois disso, o
#    programa antigo continua abrindo normalmente.
# 2. customUnInstallCheck: rede de seguranca. Se o desinstalador antigo
#    falhar por qualquer outro motivo, a atualizacao continua por cima em vez
#    de abortar (o fechamento do aplicativo aberto ja e feito antes, pelo
#    CHECK_APP_RUNNING do electron-builder).
!include "WordFunc.nsh"
!insertmacro VersionCompare

!macro zeniraRemoveBrokenUninstaller ROOT_KEY
  ReadRegStr $R0 ${ROOT_KEY} "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
  ReadRegStr $R1 ${ROOT_KEY} "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  StrCmp $R0 "" zeniraDone_${ROOT_KEY}
  StrCmp $R1 "" zeniraDone_${ROOT_KEY}
  # $R2: 0 = iguais, 1 = instalada mais nova, 2 = instalada mais antiga
  ${VersionCompare} $R0 "1.0.10" $R2
  IntCmp $R2 2 0 zeniraDone_${ROOT_KEY} zeniraDone_${ROOT_KEY}
  Delete "$R1\${UNINSTALL_FILENAME}"
  zeniraDone_${ROOT_KEY}:
!macroend

!macro customInit
  !insertmacro zeniraRemoveBrokenUninstaller HKEY_CURRENT_USER
  !insertmacro zeniraRemoveBrokenUninstaller HKEY_LOCAL_MACHINE
!macroend

!macro customUnInstallCheck
  DetailPrint "Desinstalador anterior nao respondeu; atualizando por cima dos arquivos existentes."
!macroend

!macro customUnInstallCheckCurrentUser
  DetailPrint "Desinstalador anterior nao respondeu; atualizando por cima dos arquivos existentes."
!macroend

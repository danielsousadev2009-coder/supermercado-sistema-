const { contextBridge } = require('electron')

const tokenArgument = process.argv.find(argument =>
  argument.startsWith('--supermarket-bridge-token='),
)
const bridgeToken = tokenArgument?.slice('--supermarket-bridge-token='.length)

if (bridgeToken) {
  contextBridge.exposeInMainWorld('supermarketBridgeToken', bridgeToken)
}

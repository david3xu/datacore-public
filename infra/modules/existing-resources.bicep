// Reference-only module. Never creates, modifies, or deletes anything --
// `existing` resources are read-only from Bicep's perspective, so no
// deployment using this module can recreate example-postgres or
// example-vault even by accident. Both additionally carry a
// CanNotDelete resource lock outside of Bicep, so this is defense in depth,
// not the only control.
//
// Deploy scope: the resource group that actually holds these resources
// (example-existing-resources as of 2026-08-10, passed as a parameter -- never assumed).

@description('Name of the existing Azure Database for PostgreSQL Flexible Server. Referenced only; never created or deleted here.')
param postgresServerName string

@description('Name of the existing Key Vault holding DATACORE-DATABASE-URL. Referenced only; never created or deleted here.')
param keyVaultName string

resource postgresServer 'Microsoft.DBforPostgreSQL/flexibleServers@2023-06-01-preview' existing = {
  name: postgresServerName
}

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

output postgresServerId string = postgresServer.id
output postgresServerFqdn string = postgresServer.properties.fullyQualifiedDomainName
output keyVaultId string = keyVault.id
output keyVaultUri string = keyVault.properties.vaultUri

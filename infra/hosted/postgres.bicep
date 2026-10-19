// A second, VNet-integrated Postgres Flexible Server -- private access,
// deployed into the delegated subnet network.bicep creates. Distinct
// resource, distinct name, from the existing example-postgres in
// example-existing-resources: that server stays exactly as-is, read-only-referenced by
// existing-resources.bicep, CanNotDelete-locked, untouched by this file.
// Postgres Flexible Server's network mode is create-time-only (no --vnet/
// --subnet on `az postgres flexible-server update`, confirmed against the
// live CLI before writing this), which is why this is a new server rather
// than a modification of the existing one. See
// docs/archive/architecture/azure-hybrid-deployment-plan.md, Phase 2, "Revisited
// and cleared, 2026-08-12" for the connectivity question this exists to
// resolve properly instead of leaving on the public Allow-Azure-Services
// exception permanently.
//
// Deploy scope: example-hosted-resources, alongside the VNet that holds
// its delegated subnet -- not example-existing-resources. Sized to match the existing
// server (Standard_D2ds_v5 / GeneralPurpose, 128GB P10 Premium_LRS, version
// 16, 7-day backup retention, no HA), read directly off the live server
// rather than assumed, so this is an equivalent replacement, not a guess.

@description('Azure region. Must match the VNet/subnet region.')
param location string

@description('Short name used to derive the server name.')
param namePrefix string

@description('Resource ID of the delegated Postgres subnet from network.bicep.')
param delegatedSubnetId string

@description('Resource ID of the private DNS zone from network.bicep.')
param privateDnsZoneId string

@description('Administrator login name. Matches the existing server\'s admin username so connection-string construction stays identical.')
param administratorLogin string = 'datacore'

@description('Administrator password. Generated fresh at deploy time by the deploy script, never a literal in this file or committed anywhere.')
@secure()
param administratorPassword string

@description('Postgres major version. Matches the existing server.')
param postgresVersion string = '16'

@description('Compute SKU name. Matches the existing server.')
param skuName string = 'Standard_D2ds_v5'

@description('Compute tier. Matches the existing server.')
param skuTier string = 'GeneralPurpose'

@description('Storage size in GB. Matches the existing server.')
param storageSizeGb int = 128

@description('Backup retention in days. Matches the existing server.')
param backupRetentionDays int = 7

resource postgresServer 'Microsoft.DBforPostgreSQL/flexibleServers@2023-06-01-preview' = {
  name: '${namePrefix}-pg-private'
  location: location
  sku: {
    name: skuName
    tier: skuTier
  }
  properties: {
    version: postgresVersion
    administratorLogin: administratorLogin
    administratorLoginPassword: administratorPassword
    storage: {
      storageSizeGB: storageSizeGb
    }
    backup: {
      backupRetentionDays: backupRetentionDays
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
    network: {
      delegatedSubnetResourceId: delegatedSubnetId
      privateDnsZoneArmResourceId: privateDnsZoneId
    }
    authConfig: {
      activeDirectoryAuth: 'Disabled'
      passwordAuth: 'Enabled'
    }
  }
}

output serverId string = postgresServer.id
output serverFqdn string = postgresServer.properties.fullyQualifiedDomainName
output serverName string = postgresServer.name

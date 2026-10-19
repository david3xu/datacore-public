// Phase 2 private-networking foundation: the VNet and delegated subnets
// Runtime/Coordinator/Gateway need to reach Postgres over a private endpoint
// instead of the public "Allow Azure services" exception the G7 probe used.
// See docs/archive/architecture/azure-hybrid-deployment-plan.md, Phase 2, "Revisited
// and cleared, 2026-08-12" for why the public path was provisionally
// accepted for that one throwaway measurement and why a real deployment
// still needs this.
//
// Deploy scope: example-hosted-resources, same group as main.bicep's
// Container Apps environment -- this VNet exists to carry that
// environment's infrastructure subnet and a new, separate Postgres server's
// delegated subnet, not to touch the existing example-existing-resources resources.
// existing-resources.bicep's read-only reference to example-postgres is
// untouched by this file; the new Postgres server this VNet supports is
// provisioned by postgres.bicep, a distinct resource with a distinct name.
//
// Subnet sizing verified against current Microsoft Learn guidance rather
// than assumed:
//   - Microsoft.DBforPostgreSQL/flexibleServers delegation: /28 minimum,
//     size fixed for the life of the subnet (cannot grow once a server
//     exists in it). /27 here for headroom above the minimum.
//   - Microsoft.App/environments delegation (workload-profile Container
//     Apps environments): /27 minimum. /26 here for the same reason.
// The two delegations are mutually exclusive per subnet, so this is two
// subnets, not one.

@description('Azure region for every resource in this template. No default, matching the rest of infra/hosted/ -- must be an explicit choice each deploy.')
param location string

@description('Short name used to derive resource names (VNet, subnets, private DNS zone). Matches the namePrefix convention in main.bicep.')
param namePrefix string

@description('VNet address space. Default is a distinctive /16 chosen to avoid collision with the common 10.0.0.0/16 and 10.1.0.0/16 ranges, in case this VNet is ever peered with another later.')
param vnetAddressPrefix string = '10.42.0.0/16'

@description('Delegated subnet for the new Postgres Flexible Server. Exclusive to that delegation -- no other resource type may share it.')
param postgresSubnetAddressPrefix string = '10.42.1.0/27'

@description('Delegated subnet for the Container Apps environment infrastructure. Exclusive to that delegation.')
param containerAppsSubnetAddressPrefix string = '10.42.2.0/26'

var postgresPrivateDnsZoneName = '${namePrefix}.private.postgres.database.azure.com'

resource vnet 'Microsoft.Network/virtualNetworks@2023-11-01' = {
  name: '${namePrefix}-vnet'
  location: location
  properties: {
    addressSpace: {
      addressPrefixes: [
        vnetAddressPrefix
      ]
    }
    subnets: [
      {
        name: 'postgres-subnet'
        properties: {
          addressPrefix: postgresSubnetAddressPrefix
          delegations: [
            {
              name: 'postgres-delegation'
              properties: {
                serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers'
              }
            }
          ]
        }
      }
      {
        name: 'container-apps-subnet'
        properties: {
          addressPrefix: containerAppsSubnetAddressPrefix
          delegations: [
            {
              name: 'container-apps-delegation'
              properties: {
                serviceName: 'Microsoft.App/environments'
              }
            }
          ]
        }
      }
    ]
  }
}

// Required for DNS resolution of the private-access Postgres server from
// inside the VNet -- private access mode does not work without it. Zone
// name must end in .postgres.database.azure.com per Postgres Flexible
// Server's own requirement, hence the fixed suffix rather than a free
// namePrefix-derived name.
resource postgresPrivateDnsZone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: postgresPrivateDnsZoneName
  location: 'global'
}

resource postgresPrivateDnsZoneVnetLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: postgresPrivateDnsZone
  name: '${namePrefix}-postgres-dns-link'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: {
      id: vnet.id
    }
  }
}

output vnetId string = vnet.id
output postgresSubnetId string = vnet.properties.subnets[0].id
output containerAppsSubnetId string = vnet.properties.subnets[1].id
output postgresPrivateDnsZoneId string = postgresPrivateDnsZone.id
output postgresPrivateDnsZoneName string = postgresPrivateDnsZoneName

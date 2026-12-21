import { BlockedBadge } from "fleetii-webapp";

export function Default() {
  return <BlockedBadge />;
}

export function UserAccess() {
  return <BlockedBadge>Adgang blokeret</BlockedBadge>;
}

export function NextToName() {
  return (
    <div className="flex items-center text-sm font-medium text-brand-900">
      Toyota Corolla Touring · DK 48 211
      <BlockedBadge className="ml-2" />
    </div>
  );
}

import { Phone, Info } from "lucide-react";

// What a driver with a confirmed booking sees: how to reach the host.
export function HostContact({ phone, instructions }: { phone?: string | null; instructions?: string | null }) {
  const tel = phone ? phone.replace(/[^\d+]/g, "") : "";
  return (
    <div className="space-y-3" data-testid="host-contact">
      {phone ? (
        <div className="flex items-start gap-3">
          <Phone className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
          <div>
            <p className="text-sm text-muted-foreground">Host phone</p>
            <a href={`tel:${tel}`} className="font-medium text-primary underline-offset-2 hover:underline" data-testid="link-host-phone">
              {phone}
            </a>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="text-no-host-contact">
          The host didn't leave a contact number.
        </p>
      )}
      {instructions ? (
        <div className="flex items-start gap-3">
          <Info className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
          <div>
            <p className="text-sm text-muted-foreground">Arrival instructions</p>
            <p className="font-medium whitespace-pre-line" data-testid="text-arrival-instructions">{instructions}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

import { redirect } from 'next/navigation';

/** Waybill Design moved into Courier Settings as the Waybill Preview tab. */
export default function WaybillDesignPage() {
  redirect('/delivery/settings?tab=waybill-preview');
}

// buyN sync server (Supabase). The public (anon) key is meant to be in the app: the tables are closed to it,
// and every action goes through the functions of sync_schema.sql (link code, main device, disconnected devices).
// Never put the service_role / secret key here.
export const SUPABASE = {
  url: 'https://wvbmzvsydhpwspjewasg.supabase.co',
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind2Ym16dnN5ZGhwd3NwamV3YXNnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NDQ4ODUsImV4cCI6MjExMTUyMDg4NX0.ouz0IKyl6pYLj6mnoCtsOAfliTTHARbnEkKG_ccAJ5Q',
};

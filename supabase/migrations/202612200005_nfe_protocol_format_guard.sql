alter table public.fiscal_documents
  add constraint fiscal_documents_nfe_authorized_protocol_format_check
  check (
    document_type <> 'nfe'
    or status <> 'authorized'
    or (protocol is not null and protocol ~ '^[0-9]{15}$')
  )
  not valid;

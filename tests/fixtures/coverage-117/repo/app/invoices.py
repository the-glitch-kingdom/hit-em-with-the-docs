from fastapi import APIRouter

router = APIRouter(prefix="/api/v1/invoices")


@router.get("/{invoice_id}")
def read_invoice(invoice_id):
    pass

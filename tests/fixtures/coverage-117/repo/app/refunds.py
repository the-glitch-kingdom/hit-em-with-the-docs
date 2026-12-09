from fastapi import APIRouter

router = APIRouter()


@router.post("/{refund_id}/approve")
def approve_refund(refund_id):
    pass

def require_role(*roles):
    """Usage:
        @router.get("/admin/users")
        @require_role("admin")
    """

@router.get("/admin/status")
def status():
    pass

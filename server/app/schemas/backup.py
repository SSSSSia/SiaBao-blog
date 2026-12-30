"""两种备份都只允许显式确认，目标路径和仓库不能从浏览器传入。"""
from pydantic import BaseModel, ConfigDict, StrictBool


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: StrictBool

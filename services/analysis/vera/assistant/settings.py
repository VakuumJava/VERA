"""Where the assistant connects and where its key is kept."""

import hashlib
import sys
from urllib.parse import urlsplit

from pydantic import Field, SecretStr

from vera.models import Model

SETTING = "assistant"
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


class AssistantConfig(Model):
    endpoint: str = Field(max_length=500)
    model: str = Field(min_length=1, max_length=160)
    api_key: SecretStr | None = None
    remove_key: bool = False
    # Sends functions without a question, so it stays off until the user turns it on.
    auto_review: bool = False


def is_local(url):
    return urlsplit(url).hostname in LOOPBACK


def checked_endpoint(value):
    url = urlsplit(value)
    if url.username or url.password or url.query or url.fragment or not url.hostname:
        raise ValueError("Use an API base URL without credentials, query or fragment")
    if url.scheme != "https" and not (url.scheme == "http" and is_local(value)):
        raise ValueError("Remote services require HTTPS; HTTP is allowed only for local models")
    return value.rstrip("/")


def vault():
    """The operating system's credential store. Plaintext keyring backends are never accepted."""
    if sys.platform == "win32":
        from keyring.backends.Windows import WinVaultKeyring as Backend
    elif sys.platform == "darwin":
        from keyring.backends.macOS import Keyring as Backend
    else:
        from keyring.backends.SecretService import Keyring as Backend
    try:
        if Backend.priority <= 0:
            raise RuntimeError("No secure credential store")
        return Backend()
    except Exception as exc:
        raise RuntimeError(
            "System credential store unavailable. Unlock Secret Service / Keychain / Credential Manager."
        ) from exc


def key_name(config):
    return hashlib.sha256(config["endpoint"].encode()).hexdigest()


def save_config(store, request):
    config = request.model_dump(exclude={"api_key", "remove_key"})
    config["endpoint"] = checked_endpoint(config["endpoint"])
    if request.api_key and request.api_key.get_secret_value():
        vault().set_password("VERA", key_name(config), request.api_key.get_secret_value())
    if request.remove_key:
        remove_key(config)
    store.save_setting(SETTING, config)
    return config


def remove_key(config):
    try:
        backend = vault()
    except RuntimeError:
        return
    if backend.get_password("VERA", key_name(config)):
        backend.delete_password("VERA", key_name(config))


def saved_key(config):
    """The stored key. A local server may work without one, a remote service may not."""
    local = is_local(config["endpoint"])
    try:
        key = vault().get_password("VERA", key_name(config))
    except RuntimeError:
        if not local:
            raise
        key = None
    if not key and not local:
        raise ValueError("Save the API key in the system credential store")
    return key or ""

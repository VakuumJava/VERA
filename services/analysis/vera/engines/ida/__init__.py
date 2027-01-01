"""IDA Pro and Hex-Rays, loaded only inside a separate worker process.

``startup.load`` has to run first. After it, ``program`` and the modules it uses
import IDA's own Python modules like any plugin does.
"""

"""Yjs-compatible document models shared by the four browser editors."""
import copy
import json
import re
from pathlib import Path

from pycrdt import Array, Text, Doc, Map, XmlElement, XmlFragment, XmlText

_schema = json.loads(Path(__file__).with_name("seeds.json").read_text(encoding="utf-8"))


def defaults(kind, template=False):
    return copy.deepcopy(_schema["seeds"].get(kind, {}).get("template" if template else "blank", {}))


def get_map(doc, key):
    return doc.get(key, type=Map)


def get_array(doc, key):
    return doc.get(key, type=Array)


def _xml_children(parent, nodes):
    text_node = None
    for node in nodes:
        if node["type"] == "text":
            if text_node is None:
                text_node = XmlText()
                parent.children.append(text_node)
            attrs = {mark["type"]: mark.get("attrs", {}) for mark in node.get("marks", [])}
            text_node.insert(len(text_node), node.get("text", ""), attrs)
        else:
            text_node = None
            kind = node["type"]
            if kind not in _schema["attrs"] and kind not in {
                "pageBreak", "footnote", "endnote", "wordBlock", "wordReference",
                "taskList", "taskItem", "callout", "mathInline", "mathBlock",
            }:
                raise ValueError("Unsupported Word node: " + kind)
            attrs = {key: value for key, value in {**_schema["attrs"].get(kind, {}), **node.get("attrs", {})}.items()
                     if value is not None}
            child = XmlElement(kind, attributes=attrs)
            parent.children.append(child)
            _xml_children(child, node.get("content", []))


def _xml_json(parent):
    content = []
    for child in parent.children:
        if isinstance(child, XmlText):
            for text, attrs in child.diff():
                if not text:
                    continue
                node = {"type": "text", "text": text}
                if attrs:
                    node["marks"] = [{"type": re.sub(r"--[a-zA-Z0-9+/=]{8}$", "", key), "attrs": value}
                                     for key, value in attrs.items()]
                content.append(node)
        elif isinstance(child, XmlElement):
            node = {"type": child.tag}
            attrs = dict(child.attributes)
            if attrs:
                node["attrs"] = attrs
            children = _xml_json(child)
            if children:
                node["content"] = children
            content.append(node)
    return content


def sheet_maps(doc, sheet_id):
    if sheet_id == "main":
        keys = ["cells", "content", "styles"]
    else:
        keys = [f"sheet:{sheet_id}:{key}" for key in ["cells", "meta", "styles"]]
    return tuple(get_map(doc, key) for key in keys)


def write_sheet(doc, sheet_id, sheet):
    cells, meta, styles = sheet_maps(doc, sheet_id)
    cells.update({key: str(value) for key, value in sheet.get("cells", {}).items()})
    styles.update(sheet.get("styles", {}))
    meta.update({key: value for key, value in sheet.items()
                 if key not in {"cells", "styles", "id", "extraSheets"}})
    meta.update({"rows": sheet.get("rows") or 40, "columns": sheet.get("columns") or 12})


def read_sheet(doc, sheet_id):
    cells, meta, styles = sheet_maps(doc, sheet_id)
    return {"cells": cells.to_py(), **meta.to_py(), **({"styles": styles.to_py()} if len(styles) else {})}


def make_doc(kind, content):
    doc = Doc()
    with doc.transaction():
        if kind in {"word", "slide", "mind"}:
            body_keys = {"word": {"type", "content"}, "slide": {"slides"}, "mind": {"nodes"}}[kind]
            get_map(doc, "harness:properties").update({key: value for key, value in content.items() if key not in body_keys})
        if kind == "word":
            fragment = doc.get("default", type=XmlFragment)
            _xml_children(fragment, content.get("content", []))
        elif kind == "sheet":
            write_sheet(doc, "main", content)
            for index, sheet in enumerate(content.get("extraSheets", [])):
                sheet_id = sheet.get("id") or f"import-{index}"
                get_array(doc, "sheet-order").append(sheet_id)
                write_sheet(doc, sheet_id, sheet)
        elif kind == "slide":
            for slide in content.get("slides", []):
                get_array(doc, "order").append(slide["id"])
                get_map(doc, "slide:" + slide["id"]).update(slide)
        elif kind == "python":
            doc.get("source", type=Text).insert(0, content.get("source", ""))
        elif kind == "board":
            board = get_map(doc, "board")
            for obj in content.get("objects", []):
                fields = dict(obj)
                if fields['kind']=='pen':fields['points']=Array(fields['points'])
                else:fields['text']=Text(fields['text'])
                board[fields['id']]=Map(fields)
        elif kind == "mind":
            for node in content.get("nodes", []):
                get_map(doc, "nodes")[node["id"]] = True
                get_map(doc, "node:" + node["id"]).update(node)
    return doc


def serialize(kind, doc):
    if kind == "word":
        return {**get_map(doc, "harness:properties").to_py(), "type": "doc", "content": _xml_json(doc.get("default", type=XmlFragment))}
    if kind == "sheet":
        result = read_sheet(doc, "main")
        ids = list(dict.fromkeys(get_array(doc, "sheet-order").to_py()))
        if ids:
            result["extraSheets"] = [{**read_sheet(doc, sheet_id), "id": sheet_id} for sheet_id in ids]
        return result
    if kind == "python":
        return {"source": str(doc.get("source", type=Text))}
    if kind == "board":
        return {"objects": list(get_map(doc,"board").to_py().values())}
    if kind == "slide":
        return {**get_map(doc, "harness:properties").to_py(), "slides": [get_map(doc, "slide:" + key).to_py() for key in get_array(doc, "order").to_py()]}
    if kind == "mind":
        return {**get_map(doc, "harness:properties").to_py(), "nodes": [get_map(doc, "node:" + key).to_py() for key in get_map(doc, "nodes").keys()]}
    return {}

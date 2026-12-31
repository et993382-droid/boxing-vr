#!/usr/bin/env python3
"""원투레이너 AWS SAM 템플릿의 CloudFormation 의존성 그래프에 순환(Circular dependency)이 없는지 검사한다.

`aws/template.yaml` 을 실제 AWS SAM Translator(aws-sam-translator)로 CloudFormation 템플릿으로
변환한 뒤(Serverless::Function → Lambda·Role·Permission, Serverless::HttpApi → Api·Stage 등),
모든 리소스의 Ref · Fn::GetAtt · Fn::Sub · DependsOn · Condition 참조를 모아 방향 그래프를 만들고
강하게 연결된 요소(Tarjan SCC)에 크기 2 이상의 사이클이 있으면 실패한다.

배경: PR #11 에서 BoxingFunction 의 환경변수 NAVER_CALLBACK_URL 이 `!Sub 'https://${BoxingApi}...'`
로 BoxingApi 를 참조했고, BoxingApi 의 OpenAPI 통합(uri)은 `${BoxingFunction.Arn}` 을 참조해
BoxingFunction ↔ BoxingApi 순환이 생겼다 (CloudFormation changeset FAILED).
템플릿을 고칠 때 이 스크립트로 사이클 0건을 확인한다.

사용법:
    python3 scripts/check_cfn_cycles.py                      # dev 기본 파라미터
    python3 scripts/check_cfn_cycles.py --param EnableGoogle=true --param EnableKakao=true
    python3 scripts/check_cfn_cycles.py --template aws/template.yaml --dump /tmp/cfn.json
(필요 패키지: aws-sam-translator, boto3, PyYAML — 배포·검증용 개발 환경 전용)
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import sys

PSEUDO_PARAM_NAMES = {
    "AWS::AccountId",
    "AWS::NotificationARNs",
    "AWS::NoValue",
    "AWS::Partition",
    "AWS::Region",
    "AWS::StackId",
    "AWS::StackName",
    "AWS::URLSuffix",
}
SUB_REF_PATTERN = re.compile(r"\$\{([^}!][^}]*)\}")


def load_template(path: str) -> dict:
    from samtranslator.yaml_helper import yaml_parse

    with open(path, "r", encoding="utf-8") as f:
        return yaml_parse(f.read())


def transform(template: dict, params: dict[str, str] | None = None) -> dict:
    """실제 AWS SAM Translator 로 SAM 템플릿을 CloudFormation 템플릿으로 변환한다."""
    import boto3
    from samcli.lib.intrinsic_resolver.intrinsics_symbol_table import IntrinsicsSymbolTable
    from samtranslator.parser.parser import Parser
    from samtranslator.translator.translator import Translator

    tpl = copy.deepcopy(template)
    # sam deploy 는 로컬 CodeUri 를 S3 로 패키징한 뒤 transform 한다 — 여기서는 같은 모양의 가짜 S3 URI 로 대신한다
    for res in (tpl.get("Resources") or {}).values():
        props = res.get("Properties") if isinstance(res, dict) else None
        if isinstance(props, dict) and isinstance(props.get("CodeUri"), str) and not props["CodeUri"].startswith("s3://"):
            props["CodeUri"] = "s3://dummy-bucket/okboxing/code"

    parameter_values: dict[str, str] = {}
    for name, definition in (tpl.get("Parameters") or {}).items():
        value = (params or {}).get(name, definition.get("Default"))
        if value is not None:
            parameter_values[name] = str(value)
    for name, value in IntrinsicsSymbolTable.DEFAULT_PSEUDO_PARAM_VALUES.items():
        parameter_values.setdefault(name, value)

    translator = Translator(
        managed_policy_map=None,
        sam_parser=Parser(),
        plugins=[],
        boto_session=boto3.Session(region_name="ap-northeast-2"),
    )
    return translator.translate(
        sam_template=tpl,
        parameter_values=parameter_values,
        get_managed_policy_map=lambda: {},
    )


def refs_in(node, out: set[str]) -> None:
    """노드 안의 CloudFormation 내장 함수가 참조하는 논리 ID 를 모은다."""
    if isinstance(node, dict):
        if len(node) == 1:
            key, value = next(iter(node.items()))
            if key == "Ref" and isinstance(value, str):
                out.add(value)
                return
            if key in ("Fn::GetAtt", "GetAtt"):
                if isinstance(value, str):
                    out.add(value.split(".", 1)[0])
                elif isinstance(value, list) and value and isinstance(value[0], str):
                    out.add(value[0])
                return
            if key in ("Fn::Sub", "Sub"):
                tpl = value[0] if isinstance(value, list) else value
                if isinstance(tpl, str):
                    for match in SUB_REF_PATTERN.finditer(tpl):
                        out.add(match.group(1).split(".", 1)[0].strip())
                if isinstance(value, list) and len(value) > 1 and isinstance(value[1], dict):
                    for v in value[1].values():
                        refs_in(v, out)
                return
        for value in node.values():
            refs_in(value, out)
    elif isinstance(node, list):
        for value in node:
            refs_in(value, out)


def build_graph(cfn: dict) -> tuple[dict[str, list[str]], dict[tuple[str, str], str]]:
    resources = cfn.get("Resources", {})
    conditions = cfn.get("Conditions") or {}
    graph: dict[str, list[str]] = {}
    edge_kind: dict[tuple[str, str], str] = {}

    for logical_id, res in resources.items():
        deps: set[str] = set()
        depends_on = res.get("DependsOn") if isinstance(res, dict) else None
        for dep in [depends_on] if isinstance(depends_on, str) else (depends_on or []):
            deps.add(dep)
            edge_kind[(logical_id, dep)] = "DependsOn"

        refs: set[str] = set()
        for key, value in res.items():
            if key != "DependsOn":
                refs_in(value, refs)
        for ref in refs:
            if ref in resources and ref != logical_id:
                deps.add(ref)
                edge_kind.setdefault((logical_id, ref), "ref")

        # 리소스 Condition 이 다른 리소스를 참조하면 그 조건을 통한 의존성도 생긴다
        cond_name = res.get("Condition")
        if cond_name and cond_name in conditions:
            cond_refs: set[str] = set()
            refs_in(conditions[cond_name], cond_refs)
            for ref in cond_refs:
                if ref in resources and ref != logical_id:
                    deps.add(ref)
                    edge_kind.setdefault((logical_id, ref), "Condition")

        graph[logical_id] = sorted(deps)
    return graph, edge_kind


def find_cycles(graph: dict[str, list[str]]) -> list[list[str]]:
    """Tarjan SCC — 크기 2 이상이거나 자기 자신을 참조하는 요소가 사이클이다."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    cycles: list[list[str]] = []
    counter = 0

    def strong_connect(node: str) -> None:  # noqa: PLR0912
        nonlocal counter
        index[node] = low[node] = counter
        counter += 1
        stack.append(node)
        on_stack.add(node)
        for nxt in graph.get(node, []):
            if nxt not in graph:
                continue
            if nxt not in index:
                strong_connect(nxt)
                low[node] = min(low[node], low[nxt])
            elif nxt in on_stack:
                low[node] = min(low[node], index[nxt])
        if low[node] == index[node]:
            component: list[str] = []
            while True:
                popped = stack.pop()
                on_stack.remove(popped)
                component.append(popped)
                if popped == node:
                    break
            if len(component) > 1 or node in graph.get(node, []):
                cycles.append(sorted(component))

    for node in graph:
        if node not in index:
            strong_connect(node)
    return cycles


def main() -> int:
    parser = argparse.ArgumentParser(description="CloudFormation 의존성 순환 검사 (SAM transform 포함)")
    parser.add_argument("--template", default="aws/template.yaml", help="SAM 템플릿 경로 (기본: aws/template.yaml)")
    parser.add_argument("--param", action="append", default=[], help="파라미터 오버라이드 Key=Value (여러 번 가능)")
    parser.add_argument("--dump", help="변환된 CloudFormation 템플릿 JSON 을 저장할 경로")
    args = parser.parse_args()

    params = dict(item.split("=", 1) for item in args.param)
    cfn = transform(load_template(args.template), params)
    if args.dump:
        with open(args.dump, "w", encoding="utf-8") as f:
            json.dump(cfn, f, indent=2, ensure_ascii=False)

    graph, edge_kind = build_graph(cfn)
    cycles = find_cycles(graph)
    print(f"template: {args.template}")
    print(f"resources: {len(cfn.get('Resources', {}))}")
    if not cycles:
        print("circular dependencies: 0")
        return 0

    print(f"circular dependencies: {len(cycles)}")
    for component in cycles:
        members = set(component)
        print("  cycle:", ", ".join(component))
        for node in component:
            edges = [f"{nxt} ({edge_kind.get((node, nxt), '?')})" for nxt in graph[node] if nxt in members]
            print(f"    {node} -> {', '.join(edges)}")
    return 1


if __name__ == "__main__":
    sys.exit(main())

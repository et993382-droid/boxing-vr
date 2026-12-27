/**
 * DynamoDB 접근 계층 — 단일 테이블 디자인 (modumoa aws/src/db.mjs 와 동일한 골격)
 *
 * 테이블: 환경변수 TABLE_NAME (SAM: BoxingTable)
 * 키: pk(HASH) + sk(RANGE), 모두 문자열
 *   - PROFILE:      pk=USER#<sub>, sk=PROFILE
 *   - SESSION:      pk=USER#<sub>, sk=SESSION#<sessionId>
 *   - CUSTOM COMBO: pk=USER#<sub>, sk=COMBO#<comboId>
 * 보조 인덱스 gsi1 (gsi1pk HASH / gsi1sk RANGE)
 *   - gsi1pk = USER#<sub>, gsi1sk = "<updatedAt 15자리 0패딩>#<sk>"
 *   - GET /sync?since=... 증분 조회를 인덱스 한 번으로 처리한다
 *
 * LWW(Last-Write-Wins)는 조건부 Put 으로 원자적으로 처리한다:
 *   - 톰스톤(deletedAt 있음): attribute_not_exists(updatedAt) OR updatedAt <= :u
 *   - 살아있는 레코드:        attribute_not_exists(updatedAt) OR updatedAt < :u
 *                             OR (updatedAt = :u AND attribute_not_exists(deletedAt))
 *   → 같은 시각이면 삭제(톰스톤)가 이긴다.
 */

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';

export const GSI1 = 'gsi1';

/** 톰스톤은 90일 뒤 TTL 로 자동 정리한다 */
export const TOMBSTONE_TTL_SECONDS = 90 * 24 * 60 * 60;

let _client = null;

/** 테스트 전용: mock DocumentClient 주입 */
export function _setClient(client) {
  _client = client;
}

export function getClient() {
  if (!_client) {
    _client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }
  return _client;
}

export function table() {
  const name = process.env.TABLE_NAME;
  if (!name) throw new Error('TABLE_NAME is required');
  return name;
}

/** gsi1 정렬키: updatedAt(ms)을 15자리로 0패딩해 문자열 정렬 = 시간 정렬이 되게 한다 */
export function gsi1Sk(updatedAt, sk) {
  return `${String(Math.max(0, Math.trunc(updatedAt))).padStart(15, '0')}#${sk}`;
}

/** since(ms) 초과 항목부터 조회하기 위한 gsi1sk 하한 (since+1 부터) */
export function gsi1Since(sinceMs) {
  return String(Math.max(0, Math.trunc(sinceMs)) + 1).padStart(15, '0');
}

export function isConditionalCheckFailed(e) {
  return e?.name === 'ConditionalCheckFailedException';
}

export async function getItem(pk, sk) {
  const res = await getClient().send(new GetCommand({ TableName: table(), Key: { pk, sk } }));
  return res.Item ?? null;
}

/**
 * OAuth state·일회용 코드·refresh 토큰용 단순 저장 (LWW·gsi1 미사용 항목).
 * 같은 키가 이미 있으면 덮어쓰지 않고 실패한다 (확률상 불가능한 무작위 키 충돌 방어).
 */
export async function putItem(item) {
  await getClient().send(new PutCommand({
    TableName: table(),
    Item: item,
    ConditionExpression: 'attribute_not_exists(pk)',
  }));
  return { ok: true };
}

/**
 * 조건부 삭제로 항목을 원자적으로 1회 소비한다.
 * 조건(attribute_exists(pk))이 어긋나면 null — 이미 사용·만료·없음.
 * 반환값은 삭제되기 전 원본 아이템(ALL_OLD).
 */
export async function deleteItem(pk, sk) {
  try {
    const res = await getClient().send(new DeleteCommand({
      TableName: table(),
      Key: { pk, sk },
      ConditionExpression: 'attribute_exists(pk)',
      ReturnValues: 'ALL_OLD',
    }));
    return res.Attributes ?? null;
  } catch (e) {
    if (isConditionalCheckFailed(e)) return null;
    throw e;
  }
}

/**
 * LWW 조건부 저장. 성공하면 { ok: true }, 더 새로운(또는 동시각 톰스톤) 항목이 이미 있으면 { ok: false, stale: true }.
 * item.updatedAt(숫자, 필수)과 item.deletedAt(있으면 톰스톤)을 기준으로 한다.
 */
export async function putIfNewer(item) {
  if (typeof item?.updatedAt !== 'number') throw new Error('putIfNewer: updatedAt is required');
  const condition = item.deletedAt != null
    ? 'attribute_not_exists(updatedAt) OR updatedAt <= :u'
    : 'attribute_not_exists(updatedAt) OR updatedAt < :u OR (updatedAt = :u AND attribute_not_exists(deletedAt))';
  try {
    await getClient().send(new PutCommand({
      TableName: table(),
      Item: item,
      ConditionExpression: condition,
      ExpressionAttributeValues: { ':u': item.updatedAt },
    }));
    return { ok: true };
  } catch (e) {
    if (isConditionalCheckFailed(e)) return { ok: false, stale: true };
    throw e;
  }
}

/** gsi1 에서 gsi1pk = pk 이고 updatedAt > sinceMs 인 항목을 페이지네이션까지 모두 읽는다 */
export async function queryByGsi1(pk, sinceMs = 0) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await getClient().send(new QueryCommand({
      TableName: table(),
      IndexName: GSI1,
      KeyConditionExpression: 'gsi1pk = :pk AND gsi1sk >= :from',
      ExpressionAttributeValues: { ':pk': pk, ':from': gsi1Since(sinceMs) },
      ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}),
    }));
    items.push(...(res.Items ?? []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

/** handler.mjs 가 주입하는 저장소 인터페이스 (테스트에서는 동일 모양의 mock repo 를 넣는다) */
export function createDynamoRepo() {
  return {
    get: getItem,
    putIfNewer,
    queryByGsi1,
    put: putItem,
    delete: deleteItem,
  };
}
